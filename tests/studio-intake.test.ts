import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import { seedOrganization } from "../apps/server/src/organization.js";
import { migrateGeneralWorkspace } from "../apps/server/src/workspace-migration.js";
import { StudioIntake } from "../apps/server/src/studio-intake.js";
import { inference } from "../apps/server/src/inference.js";
import type { RoutingDecision } from "../packages/shared/src/types.js";
let store: Store, intake: StudioIntake, dir: string;
let provider: "local" | "cloud" = "cloud";
const manager = { pump: vi.fn() };
const plan = {
  summary: "Review the requested scope.",
  steps: ["Inspect the supplied description", "Report findings"],
  validation: ["Check findings against the request"],
};
const route = vi.fn(async (): Promise<RoutingDecision> => ({
  id: randomUUID(),
  projectId: "workspace",
  departmentId: "studio",
  targetDepartmentId: "studio",
  targetProjectId: "workspace",
  prompt: "Review",
  provider,
  agentId: "studio_reviewer",
  modelProvider: provider,
  reason: "Reviewer fits this request",
  policyOverride: false,
  model: "ollama/fixture",
  elapsedMs: 1,
  createdAt: new Date().toISOString(),
}));
const prepare = vi.fn(async () => ({
  plan,
  model: "ollama/fixture",
  usage: { inputTokens: 12, outputTokens: 9 },
}));
beforeEach(() => {
  config.legacyGodot = false;
  config.executionBackend = "opencode-v2";
  config.ollamaModel = config.opencodeModel = "fixture";
  dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-intake-"));
  config.projects = [{ id: "workspace", name: "Workspace", path: dir }];
  store = new Store(path.join(dir, "db.sqlite"));
  seedOrganization(store);
  migrateGeneralWorkspace(store);
  provider = "cloud";
  route.mockClear();
  prepare.mockClear();
  manager.pump.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ models: [{ name: "fixture" }] })),
  );
  intake = new StudioIntake(store, manager, route, prepare);
});
afterEach(() => {
  intake.close();
  store.close();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});
const input = () => ({
  requestId: randomUUID(),
  projectId: "workspace",
  departmentId: "studio",
  prompt: "Review the supplied description",
  executionMode: "auto",
});
async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error("Fixture did not reach expected stage");
}
async function ready(id: string) {
  intake.pump();
  await until(() => store.task(id).intake?.phase === "queued_preparation");
  await new Promise((r) => setTimeout(r, 0));
  intake.pump();
  await until(() => store.task(id).state === "awaiting_approval");
}
it("saves immediately, deduplicates lost responses and keeps the same ID through delegation, local planning and cloud approval", async () => {
  const request = input(),
    task = intake.submit(request);
  expect(task.state).toBe("draft");
  expect(task.startedAt).toBeNull();
  expect(route).not.toHaveBeenCalled();
  expect(intake.submit(request).id).toBe(task.id);
  expect(store.tasks()).toHaveLength(1);
  expect(() => intake.submit({ ...request, prompt: "Changed" })).toThrow(
    /already used/,
  );
  await ready(task.id);
  const t = store.task(task.id);
  expect(t.agentInstanceId).toBe("studio_reviewer");
  expect(t.intake?.plan).toEqual(plan);
  expect(t.provider).toBe("cloud");
  expect(t.approvalType).toBe("cloud");
  expect(t.startedAt).toBeNull();
  expect(t.sessionId).toBeNull();
  expect(t.prompt).toContain(plan.summary);
  expect(manager.pump).not.toHaveBeenCalled();
  expect(() => intake.approve(task.id, { approvePlan: true })).toThrow(
    /No prepared local/,
  );
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(store.events(0, task.id).map((e) => e.kind)).toContain(
    "request.assigned",
  );
});
it.each(["local", "cloud"] as const)(
  "routes a single task once and reviews its original scope for %s execution",
  async (mode) => {
    provider = mode;
    const request = {
      ...input(),
      workflow: "single",
      prompt: "Move the toolbar below the title",
    };
    const agent = store
      .records<any>("instance")
      .find((a) => a.id === "studio_reviewer");
    store.saveRecord("instance", {
      ...agent,
      permissions: {
        ...agent.permissions,
        workspace: "edit",
        tools: "project",
      },
    });
    const task = intake.submit(request);
    intake.pump();
    await until(() => store.task(task.id).state === "awaiting_approval");
    expect(intake.submit(request).id).toBe(task.id);
    expect(store.tasks()).toHaveLength(1);
    expect(store.task(task.id)).toMatchObject({
      prompt: expect.stringContaining(request.prompt),
      startedAt: null,
      approvalType: mode === "cloud" ? "cloud" : "review",
      intake: { workflow: "single", phase: "awaiting_review" },
    });
    expect(store.task(task.id).intake?.plan).toBeUndefined();
    expect(route).toHaveBeenCalledTimes(1);
    expect(prepare).not.toHaveBeenCalled();
    expect(manager.pump).not.toHaveBeenCalled();
    if (mode === "local") {
      expect(() => intake.approve(task.id, { approvePlan: true })).toThrow(
        /checkpoint consent/,
      );
      expect(
        intake.approve(task.id, { approvePlan: true, checkpoint: true }).state,
      ).toBe("queued");
    }
  },
);
it.each([true, false])(
  "uses the tagged specialist without manager inference (planned=%s)",
  async (planned) => {
    const pm = store
      .records<any>("instance")
      .find((agent) => agent.id === "studio_manager");
    store.saveRecord("instance", { ...pm, managerCodex: true });
    const request = {
      ...input(),
      specialistId: "studio_reviewer",
      executionMode: "codex",
      ...(planned ? {} : { workflow: "single" }),
    };
    const task = intake.submit(request);
    expect(intake.submit(request).id).toBe(task.id);
    expect(() =>
      intake.submit({ ...request, specialistId: "studio_engineer" }),
    ).toThrow(/already used/);
    if (planned) await ready(task.id);
    else {
      intake.pump();
      await until(() => store.task(task.id).state === "awaiting_approval");
    }
    expect(store.task(task.id)).toMatchObject({
      agentInstanceId: request.specialistId,
      approvalType: "cloud",
      startedAt: null,
    });
    expect(store.tasks()).toHaveLength(1);
    expect(route).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledTimes(planned ? 1 : 0);
  },
);
it("rejects unavailable and manager tags before creating a task", () => {
  for (const specialistId of ["unknown", "studio_manager"])
    expect(() => intake.submit({ ...input(), specialistId })).toThrow();
  expect(store.tasks()).toHaveLength(0);
});
it("local work also waits for owner approval and duplicate approval cannot enqueue twice", async () => {
  provider = "local";
  const t = intake.submit(input());
  await ready(t.id);
  expect(store.task(t.id).approvalType).toBe("review");
  expect(manager.pump).not.toHaveBeenCalled();
  expect(intake.approve(t.id, { approvePlan: true }).state).toBe("queued");
  expect(manager.pump).toHaveBeenCalledTimes(1);
  expect(() => intake.approve(t.id, { approvePlan: true })).toThrow(
    /No prepared local/,
  );
});
it("a writable local plan cannot start without explicit checkpoint consent", async () => {
  provider = "local";
  const a = store
    .records<any>("instance")
    .find((a) => a.id === "studio_reviewer");
  store.saveRecord("instance", {
    ...a,
    permissions: { ...a.permissions, workspace: "edit", tools: "project" },
  });
  prepare.mockResolvedValueOnce({
    plan: { ...plan, steps: ["Remove unused asset files"] },
    model: "ollama/fixture",
    usage: { inputTokens: 12, outputTokens: 9 },
  });
  const t = intake.submit(input());
  await ready(t.id);
  expect(store.task(t.id).risk).toBe("high");
  expect(() => intake.approve(t.id, { approvePlan: true })).toThrow(
    /checkpoint consent/,
  );
  expect(manager.pump).not.toHaveBeenCalled();
  expect(store.task(t.id).state).toBe("awaiting_approval");
  expect(
    intake.approve(t.id, { approvePlan: true, checkpoint: true }).checkpoint,
  ).toBe(true);
});
it("cancelled routing does not hand off, and model failures remain visible without executing", async () => {
  let finish!: (d: RoutingDecision) => void;
  const decision = await route();
  route.mockImplementationOnce(
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  const t = intake.submit(input());
  intake.pump();
  await until(() => store.task(t.id).intake?.phase === "routing");
  intake.cancel(t.id);
  finish(decision);
  await new Promise((r) => setTimeout(r, 10));
  expect(store.task(t.id).state).toBe("cancelled");
  expect(prepare).not.toHaveBeenCalled();
  route.mockRejectedValueOnce(Error("Local manager unavailable"));
  const failed = intake.submit(input());
  intake.pump();
  await until(() => store.task(failed.id).state === "failed");
  expect(store.task(failed.id).error).toContain("unavailable");
  expect(manager.pump).not.toHaveBeenCalled();
  const child = intake.retry(failed.id);
  expect(intake.retry(failed.id).id).toBe(child.id);
  expect(child.state).toBe("draft");
});
it("restart retains queued requests and awaiting review, but never replays interrupted inference", async () => {
  const queued = intake.submit(input());
  const interrupted = intake.submit(input());
  store.patch(interrupted.id, {
    intake: { ...interrupted.intake!, phase: "preparing" },
  });
  intake.close();
  store.close();
  store = new Store(path.join(dir, "db.sqlite"));
  intake = new StudioIntake(store, manager, route, prepare);
  expect(store.task(interrupted.id).state).toBe("failed");
  expect(store.task(queued.id).intake?.phase).toBe("queued");
  await ready(queued.id);
  intake.close();
  store.close();
  store = new Store(path.join(dir, "db.sqlite"));
  intake = new StudioIntake(store, manager, route, prepare);
  expect(store.task(queued.id).state).toBe("awaiting_approval");
  expect(store.task(queued.id).intake?.plan).toEqual(plan);
  expect(manager.pump).not.toHaveBeenCalled();
});
it("assigns already-routed work during another room's inference, but waits for the lease before preparing", async () => {
  const p = await route();
  store.saveProposal(p);
  const t = intake.recoverProposal(p.id);
  expect(intake.recoverProposal(p.id).id).toBe(t.id);
  route.mockClear();
  const release = inference.acquire("Other room task");
  try {
    intake.pump();
    // The saved routing needs no model, so assignment proceeds…
    await until(() => store.task(t.id).intake?.phase === "queued_preparation");
    await new Promise((r) => setTimeout(r, 0));
    intake.pump();
    await new Promise((r) => setTimeout(r, 50));
    // …but local preparation (inference) waits for the lease.
    expect(store.task(t.id).intake?.phase).toBe("queued_preparation");
  } finally {
    release();
  }
  intake.pump();
  await until(() => store.task(t.id).state === "awaiting_approval");
  expect(route).not.toHaveBeenCalled();
  expect(store.task(t.id).routing?.id).toBe(p.id);
  expect(manager.pump).not.toHaveBeenCalled();
});
it("keeps an assigned request visible and queued when Ollama is offline, without attempting inference", async () => {
  intake.close();
  intake = new StudioIntake(store, manager, route);
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      throw Error("Ollama offline fixture");
    }),
  );
  const p = await route();
  store.saveProposal(p);
  const t = intake.recoverProposal(p.id);
  intake.pump();
  await until(() => store.task(t.id).intake?.phase === "queued_preparation");
  await new Promise((r) => setTimeout(r, 0));
  intake.pump();
  await until(() => !!store.task(t.id).queueReason);
  expect(store.task(t.id).state).toBe("draft");
  expect(store.task(t.id).queueReason).toContain(
    "Waiting for local specialist preparation",
  );
  expect(calls.every((url) => url.endsWith("/api/tags"))).toBe(true);
  expect(manager.pump).not.toHaveBeenCalled();
});
