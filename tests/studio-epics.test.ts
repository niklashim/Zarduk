import { configureTestTeam } from "./fixtures/configured-team.js";
import { expect, it, vi } from "vitest";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { config } from "../apps/server/src/config.js";
import { createApp } from "../apps/server/src/app.js";
import { Store } from "../apps/server/src/store.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import type { ExecutionMode, Task } from "../packages/shared/src/types.js";
import {
  resolveAgent,
  restrictChoice,
} from "../apps/server/src/manager-profiles.js";

const outline = ["Create the shader", "Verify the shader"];
const assign = (
  title: string,
  agentId: string,
  stage: number,
  prompt: string,
) => ({
  action: "assign",
  summary: `Assign ${title} to ${agentId}.`,
  ...(stage === 0 ? { outline } : {}),
  task: { title, agentId, stage, prompt, provider: "local" },
});
const first = assign(
  "Create boss shader",
  "studio_engineer",
  0,
  "Create the boss shader.",
);
const check = assign(
  "Verify boss shader",
  "studio_reviewer",
  1,
  "Independently verify the shader.",
);
const ready = {
  action: "ready",
  summary: "The shader and its follow-up verification completed.",
};

async function fixture(
  test: (options: {
    store: Store;
    post: (endpoint: string, body: unknown) => Promise<Response>;
    submit: (mode?: ExecutionMode) => Promise<Task>;
    nextDecision: (decision: unknown, report?: string) => void;
    reviewInputs: string[];
    workerPrompts: string[];
  }) => Promise<void>,
) {
  const old = { ...config };
  const dir = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "zarduk-epics-")),
  );
  const store = new Store(path.join(dir, "studio.sqlite"));
  Object.assign(config, {
    executionBackend: "opencode-v2",
    legacyGodot: false,
    projects: [{ id: "workspace", name: "Fixture", path: dir }],
    bridgeTokenFile: path.join(dir, "token"),
    workerUrl: "http://127.0.0.1:4345",
    ollamaUrl: "http://127.0.0.1:4346",
    ollamaModel: "fixture",
    opencodeModel: "fixture",
  });
  await writeFile(config.bridgeTokenFile, "fixture-only-token");
  const decisions: unknown[] = [];
  const reports: string[] = [];
  const reviewInputs: string[] = [];
  const workerPrompts: string[] = [];
  const stream = (rows: unknown[]) =>
    new Response(rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  const nativeFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
    if (url.startsWith(config.ollamaUrl)) {
      if (url.endsWith("/api/tags") || url.endsWith("/api/ps"))
        return Response.json({ models: [{ name: "fixture" }] });
      if (url.endsWith("/api/show"))
        return Response.json({ capabilities: ["tools"] });
      const request = JSON.parse(String(options?.body));
      const isReview = !!request.format?.properties?.action;
      if (isReview) reviewInputs.push(request.messages[1].content);
      const content = isReview
        ? decisions.shift()
        : {
            summary: "Prepare the assigned work.",
            steps: ["Inspect the shader files"],
            validation: ["Report evidence for acceptance"],
          };
      return stream([
        {
          done: true,
          done_reason: "stop",
          message: { content: JSON.stringify(content) },
        },
      ]);
    }
    if (url.startsWith(config.workerUrl)) {
      if (url.endsWith("/reset")) return Response.json({ stopped: true });
      if (url.endsWith("/connections"))
        return Response.json({
          connected: true,
          models: [
            {
              providerID: "openai",
              id: "gpt-6.2-sol",
              enabled: true,
              tools: true,
            },
          ],
        });
      if (url.endsWith("/health")) return Response.json({ status: "online" });
      const request = JSON.parse(String(options?.body));
      if (url.endsWith("/manager")) {
        reviewInputs.push(request.messages[1].content);
        return Response.json({
          text: JSON.stringify(decisions.shift()),
          model: request.approvedManagerModel || "opencode/free-fixture",
          inference: "cloud",
        });
      }
      if (url.endsWith("/runs")) {
        workerPrompts.push(request.prompt);
        const event = (data: unknown) => ({
          type: "output",
          stream: "stdout",
          text: JSON.stringify(data) + "\n",
        });
        return stream([
          { type: "started", sessionID: "fixture" },
          event({
            type: "text",
            part: { type: "tool", text: "Raw tool status" },
          }),
          event({
            type: "text",
            part: { type: "text", key: "report", text: "Partial response" },
          }),
          event({
            type: "text",
            part: { type: "text", key: "report", text: reports.shift() },
          }),
          event({ type: "step_finish", part: { reason: "stop" } }),
          { type: "exit", code: 0 },
        ]);
      }
      return Response.json({ stopped: true });
    }
    return nativeFetch(url, options);
  });
  const manager = new TaskManager(store);
  configureTestTeam(store);
  const { app, close } = createApp(store, manager);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const post = (endpoint: string, body: unknown) =>
    fetch(url + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const request = {
    requestId: crypto.randomUUID(),
    projectId: "workspace",
    departmentId: "studio",
    executionMode: "local",
    prompt: "Create and verify a shader for the boss level.",
    epic: true,
  };
  try {
    await test({
      store,
      post,
      workerPrompts,
      reviewInputs,
      nextDecision: (decision, report) => {
        decisions.push(decision);
        if (report) reports.push(report);
      },
      submit: async (mode = "local") => {
        const response = await post("/studio/requests", {
          ...request,
          executionMode: mode,
        });
        expect(response.status).toBe(202);
        return response.json();
      },
    });
  } finally {
    close();
    await manager.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    vi.unstubAllGlobals();
    Object.assign(config, old);
    await rm(dir, { recursive: true, force: true });
  }
}

it("returns specialist findings to the manager through QA and a fix before the owner closes the epic", async () => {
  await fixture(
    async ({
      submit,
      store,
      post,
      reviewInputs,
      workerPrompts,
      nextDecision,
    }) => {
      const shaderReport =
        "Created the shield shader. " +
        "Detail. ".repeat(600) +
        "QA should verify it at low light.";
      nextDecision(first, shaderReport);
      const epic = await submit();
      expect(epic.epic?.phase).toBe("queued");
      expect((await submit()).id).toBe(epic.id);
      const owner = (body: unknown) =>
        post(`/studio/epics/${epic.id}/decision`, body);
      expect((await owner({ action: "close" })).status).toBe(409);
      const run = async (index: number, title: string) => {
        await vi.waitFor(
          () => {
            expect(
              store.task(epic.id).epic?.phase,
              store.task(epic.id).epic?.summary,
            ).not.toBe("blocked");
            const tasks = store
              .tasks()
              .filter((task) => task.epicId === epic.id);
            expect(tasks).toHaveLength(index + 1);
            expect(tasks[0]).toMatchObject({
              title,
              state: "awaiting_approval",
            });
          },
          { timeout: 4000 },
        );
        const task = store.task(store.task(epic.id).epic!.activeTaskId!);
        expect(task.startedAt).toBeNull();
        expect(workerPrompts).toHaveLength(index);
        expect(
          (
            await post(`/tasks/${task.id}/approve-plan`, {
              approvePlan: true,
              checkpoint: true,
            })
          ).status,
        ).toBe(200);
        await vi.waitFor(
          () => expect(store.task(task.id).state).toBe("completed"),
          { timeout: 4000 },
        );
        return store.task(task.id);
      };
      nextDecision(check, "QA failed: the shader flashes at low light.");
      const shader = await run(0, first.task.title);
      expect(shader.result).toBe(shaderReport);
      nextDecision(
        assign(
          "Fix low-light flash",
          "studio_engineer",
          0,
          "Fix the low-light flash QA found.",
        ),
        "Fixed the low-light flash.",
      );
      const qa = await run(1, check.task.title);
      expect(qa.agentInstanceId).toBe("studio_reviewer");
      const excerpt = JSON.parse(reviewInputs[1]).specialistReports[0].report;
      expect(excerpt).toHaveLength(3000);
      expect(excerpt).toMatch(/^Created the shield shader/);
      expect(excerpt).toMatch(/QA should verify it at low light\.$/);
      nextDecision(
        assign(
          "Verify the fix",
          "studio_reviewer",
          1,
          "Repeat the low-light test.",
        ),
        "The low-light test now passes.",
      );
      await run(2, "Fix low-light flash");
      expect(reviewInputs[2]).toContain(qa.result);
      nextDecision(ready);
      await run(3, "Verify the fix");
      await vi.waitFor(
        () => expect(store.task(epic.id).epic?.phase).toBe("awaiting_owner"),
        { timeout: 4000 },
      );
      expect(store.task(epic.id).state).toBe("draft");
      expect(
        store.events(0, epic.id).filter((e) => e.kind === "epic.handoff"),
      ).toHaveLength(4);
      expect(workerPrompts[2]).toContain("Fix the low-light flash QA found.");
      // Each stage receives the previous stage's own report, not only the PM's summary.
      expect(workerPrompts[1]).toContain("Previous stage (context only");
      expect(workerPrompts[1]).toContain(shaderReport.slice(0, 40));
      expect(workerPrompts[2]).toContain("report the outcome");
      nextDecision(ready);
      expect(
        (
          await owner({
            action: "feedback",
            feedback: "Confirm the low-light verification in the summary.",
          })
        ).status,
      ).toBe(200);
      await vi.waitFor(
        () => expect(store.task(epic.id).epic?.phase).toBe("awaiting_owner"),
        { timeout: 4000 },
      );
      expect(reviewInputs[5]).toContain("Confirm the low-light verification");
      // Acted-on feedback moves to history so later reviews don't redo it.
      expect(store.task(epic.id).epic?.feedback).toBeUndefined();
      expect(store.task(epic.id).epic?.addressedFeedback).toEqual([
        "Confirm the low-light verification in the summary.",
      ]);
      expect((await owner({ action: "close" })).status).toBe(200);
      expect(store.task(epic.id)).toMatchObject({
        state: "completed",
        reviewState: "accepted",
        epic: { phase: "closed" },
      });
      expect((await owner({ action: "close" })).status).toBe(200);
      const closed = store.task(epic.id);
      const children = store.tasks().filter((task) => task.epicId === epic.id);
      expect(closed.finishedAt).toBeTruthy();
      expect(store.clearHistory([epic.id])).toEqual([epic.id]);
      expect((await owner({ action: "reopen" })).status).toBe(200);
      expect((await owner({ action: "reopen" })).status).toBe(200);
      expect(store.task(epic.id)).toMatchObject({
        state: "draft",
        reviewState: "pending",
        finishedAt: null,
        epic: { ...closed.epic, phase: "awaiting_owner" },
      });
      expect(store.task(epic.id).reviewedAt).toBeUndefined();
      expect(store.clearedTaskIds()).not.toContain(epic.id);
      expect(store.tasks().filter((task) => task.epicId === epic.id)).toEqual(
        children,
      );
      expect(
        store
          .events(0, epic.id)
          .filter((event) => event.kind === "epic.reopened"),
      ).toHaveLength(1);
      expect(reviewInputs).toHaveLength(6);
      nextDecision(ready);
      expect(
        (
          await owner({
            action: "feedback",
            feedback: "Add the QA evidence to the reopened epic summary.",
          })
        ).status,
      ).toBe(200);
      await vi.waitFor(
        () => expect(store.task(epic.id).epic?.phase).toBe("awaiting_owner"),
        { timeout: 4000 },
      );
      expect(reviewInputs[6]).toContain(
        "Add the QA evidence to the reopened epic summary.",
      );
    },
  );
}, 20000);

it("deletes a blocked epic, cancels pending subtasks and preserves its history", async () => {
  await fixture(async ({ store, post }) => {
    const input = {
      projectId: "workspace",
      departmentId: "studio",
      provider: "local",
      prompt: "Build shader",
    } as const;
    const parent = store.create(
      {
        ...input,
        title: "Build shader",
        epic: {
          requestId: crypto.randomUUID(),
          phase: "awaiting_owner",
          outline,
          managerCodex: false,
        },
      },
      "fixture",
      "draft",
    );
    const decision = `/studio/epics/${parent.id}/decision`;
    const remove = () => post(decision, { action: "delete" });
    expect((await remove()).status).toBe(409);
    store.patch(parent.id, { epic: { ...parent.epic!, phase: "blocked" } });
    store.event(parent.id, "epic.blocked", "The manager needs owner input.");

    const child = (title: string, state: Task["state"]) => {
      const task = store.create({ ...input, title }, "fixture", state);
      return store.patch(task.id, { epicId: parent.id });
    };
    const finished = store.patch(child("Implemented shader", "completed").id, {
      result: "Shader ready",
    });
    const awaiting = child("Verify shader", "awaiting_approval");
    const running = child("Active review", "running");
    const unrelated = store.create(
      { ...input, title: "Unrelated work" },
      "fixture",
      "awaiting_approval",
    );

    expect((await remove()).status).toBe(409);
    expect(store.task(awaiting.id).state).toBe("awaiting_approval");
    expect(store.clearedTaskIds()).not.toContain(parent.id);
    store.transition(running.id, "cancelled");
    for (let retry = 0; retry < 2; retry++) {
      const response = await remove();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        id: parent.id,
        reference: parent.reference,
        state: "cancelled",
        epic: { phase: "cancelled" },
      });
    }
    expect(store.clearedTaskIds()).toEqual([parent.id]);
    expect(store.task(awaiting.id).state).toBe("cancelled");
    expect(store.task(finished.id)).toEqual(finished);
    expect(store.task(unrelated.id)).toEqual(unrelated);
    expect(
      store
        .events(0, parent.id)
        .map((event) => event.kind)
        .filter((kind) => kind.startsWith("epic.")),
    ).toEqual(["epic.blocked", "epic.deleted"]);

    expect(
      (await post("/tasks/history/restore", { taskIds: [parent.id] })).status,
    ).toBe(200);
    expect(store.clearedTaskIds()).toEqual([]);
    expect((await post(decision, { action: "resume" })).status).toBe(409);
    expect(
      (
        await post(`/studio/epics/${parent.id}/messages`, {
          id: crypto.randomUUID(),
          content: "Start work again",
        })
      ).status,
    ).toBe(409);
  });
});

it("requires a fresh Codex approval for specialist reports and rejects stale approvals", async () => {
  await fixture(async ({ submit, store, post, nextDecision, reviewInputs }) => {
    const pm = store
      .records<any>("instance")
      .find((agent) => agent.id === "studio_manager");
    store.saveRecord("instance", { ...pm, managerCodex: true });
    store.saveSetting("codex:enabled", true);
    store.saveSetting("scheduler:policy", {
      concurrency: 1,
      localMemoryBudgetBytes: 8 * 1024 ** 3,
      cloudTaskLimit: 1,
    });
    nextDecision(
      { ...first, outline: [outline[0]] },
      "Specialist findings for the next review.",
    );
    const epic = await submit("auto");
    expect(epic).toMatchObject({
      state: "awaiting_approval",
      epic: { reviewTurn: 1 },
    });
    expect(reviewInputs).toHaveLength(0);
    const approve = (reviewTurn: number) =>
      post(`/tasks/${epic.id}/approve-manager`, {
        approveManagerCodex: true,
        model: "openai/gpt-6.2-sol",
        reviewTurn,
      });
    expect((await approve(1)).status).toBe(200);
    await vi.waitFor(
      () => {
        expect(
          store.task(epic.id).epic?.phase,
          store.task(epic.id).epic?.summary,
        ).not.toBe("blocked");
        const child = store.task(epic.id).epic?.activeTaskId;
        expect(child && store.task(child).state).toBe("awaiting_approval");
      },
      { timeout: 4000 },
    );
    const child = store.task(epic.id).epic!.activeTaskId!;
    expect(
      (
        await post(`/tasks/${child}/approve-plan`, {
          approvePlan: true,
          checkpoint: true,
        })
      ).status,
    ).toBe(200);
    await vi.waitFor(
      () =>
        expect(store.task(epic.id)).toMatchObject({
          state: "awaiting_approval",
          epic: { reviewTurn: 2 },
        }),
      { timeout: 4000 },
    );
    expect((await approve(1)).status).toBe(409);
    expect(reviewInputs).toHaveLength(1);
    nextDecision(ready);
    expect((await approve(2)).status).toBe(200);
    await vi.waitFor(
      () => expect(store.task(epic.id).epic?.phase).toBe("awaiting_owner"),
      { timeout: 4000 },
    );
    expect(reviewInputs[1]).toContain(
      "Specialist findings for the next review.",
    );
  });
}, 12000);

it("automatically approves routine Codex reviews and specialist runs in the selected room", async () => {
  await fixture(
    async ({
      submit,
      store,
      post,
      nextDecision,
      reviewInputs,
      workerPrompts,
    }) => {
      const agents = store.records<any>("instance");
      const pm = agents.find((agent) => agent.id === "studio_manager");
      const engineer = agents.find((agent) => agent.id === "studio_engineer");
      store.saveRecord("instance", { ...pm, managerCodex: true });
      store.saveRecord("instance", {
        ...engineer,
        permissions: {
          ...engineer.permissions,
          workspace: "edit",
          tools: "project",
        },
      });
      store.saveSetting("codex:enabled", true);
      store.saveSetting("scheduler:policy", {
        concurrency: 1,
        localMemoryBudgetBytes: 8 * 1024 ** 3,
        cloudTaskLimit: 1,
      });
      const standalone = async (
        departmentId: string,
        agentInstanceId: string,
        prompt: string,
      ) => {
        const response = await post("/org/tasks", {
          projectId: "workspace",
          departmentId,
          agentInstanceId,
          title: prompt,
          prompt,
          provider: "cloud",
        });
        expect(response.status).toBe(201);
        return (await response.json()) as Task;
      };
      const highRisk = await standalone(
        "studio",
        "studio_engineer",
        "Delete project files",
      );
      const otherRoom = await standalone(
        "infra",
        "infra_devops",
        "Review project documentation",
      );
      const epic = await submit("auto");
      expect(epic).toMatchObject({
        state: "awaiting_approval",
        approvalType: "manager",
      });
      expect(reviewInputs).toHaveLength(0);

      const policy = (
        enabled: boolean,
        projectId = "workspace",
        level: "safe" | "all" = "all",
      ) =>
        post("/studio/auto-approval", {
          enabled,
          projectId,
          departmentId: "studio",
          level,
        });
      expect((await policy(true, "wrong-workspace")).status).toBe(409);
      nextDecision(first, "Shader generated and ready to verify.");
      nextDecision(
        { ...check, task: { ...check.task, provider: "cloud" } },
        "Shader verification passed.",
      );
      nextDecision(ready);
      // "Safe" only approves local read-only runs: the cloud manager review waits.
      expect((await policy(true, "workspace", "safe")).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(store.task(epic.id)).toMatchObject({
        state: "awaiting_approval",
        approvalType: "manager",
      });
      expect(reviewInputs).toHaveLength(0);
      const response = await policy(true);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        autoApprovalScopes: [
          { departmentId: "studio", projectId: "workspace", level: "all" },
        ],
      });
      await vi.waitFor(
        () => {
          expect(
            store.task(epic.id).epic?.phase,
            store.task(epic.id).epic?.summary,
          ).toBe("awaiting_owner");
        },
        { timeout: 8000 },
      );
      const subtasks = store
        .tasks()
        .filter((task) => task.epicId === epic.id)
        .reverse();
      expect(subtasks).toMatchObject([
        {
          state: "completed",
          approvalDecision: "approved_risk",
          checkpoint: true,
        },
        {
          state: "completed",
          approvalDecision: "approved_execution",
          checkpoint: false,
          model: "openai/gpt-6.2-sol",
        },
      ]);
      expect(reviewInputs).toHaveLength(3);
      expect(workerPrompts).toHaveLength(2);
      expect(store.task(epic.id).state).toBe("draft");
      for (const task of [highRisk, otherRoom])
        expect(store.task(task.id).state).toBe("awaiting_approval");

      expect((await policy(false)).status).toBe(200);
      const pending = await standalone(
        "studio",
        "studio_reviewer",
        "Review README",
      );
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(store.task(pending.id).state).toBe("awaiting_approval");
      expect(workerPrompts).toHaveLength(2);
    },
  );
}, 15000);
it("retries a stopped stage with the same brief and specialist, without a new manager review", async () => {
  await fixture(async ({ store, post }) => {
    const input = {
      projectId: "workspace",
      departmentId: "studio",
      provider: "local",
      prompt: "Build shader",
    } as const;
    const parent = store.create(
      {
        ...input,
        title: "Build shader",
        epic: {
          requestId: crypto.randomUUID(),
          phase: "working",
          outline,
          managerCodex: false,
        },
      },
      "fixture",
      "draft",
    );
    const decision = `/studio/epics/${parent.id}/decision`;
    const routing = {
      id: crypto.randomUUID(),
      projectId: "workspace",
      departmentId: "studio",
      targetDepartmentId: "studio",
      targetProjectId: "workspace",
      agentId: "infra_devops",
      agentInstanceId: "infra_devops",
      prompt:
        "Epic goal (context only):\nBuild shader\n\nAssigned subtask:\nWrite the shader",
      provider: "local",
      modelProvider: "local",
      reason: "fixture",
      policyOverride: false,
      model: "fixture",
      elapsedMs: 0,
      createdAt: new Date().toISOString(),
    };
    const stopped = store.patch(
      store.create(
        { ...input, title: "Write the shader" },
        "fixture",
        "cancelled",
      ).id,
      { epicId: parent.id, epicStage: 0, routing: routing as never },
    );
    store.patch(parent.id, {
      epic: { ...parent.epic!, activeTaskId: stopped.id },
    });
    // Only a paused epic can retry.
    expect((await post(decision, { action: "retry" })).status).toBe(409);
    store.patch(parent.id, {
      epic: { ...store.task(parent.id).epic!, phase: "blocked" },
    });
    const response = await post(decision, { action: "retry" });
    expect(response.status, await response.clone().text()).toBe(200);
    const epic = store.task(parent.id).epic!;
    expect(epic.phase).toBe("working");
    expect(epic.activeTaskId).not.toBe(stopped.id);
    const retried = store.task(epic.activeTaskId!);
    expect(retried).toMatchObject({
      title: "Write the shader",
      epicId: parent.id,
      epicStage: 0,
      routing: { prompt: routing.prompt, agentId: "infra_devops" },
      intake: { workflow: "single" },
    });
    expect(retried.routing!.id).not.toBe(routing.id);
    expect(
      store.events(0, parent.id).some((e) => e.kind === "epic.retried"),
    ).toBe(true);
    // A run whose stop was never confirmed must not be started twice.
    store.patch(retried.id, { error: "Worker stop unconfirmed" });
    store.transition(retried.id, "cancelled");
    store.patch(parent.id, {
      epic: { ...store.task(parent.id).epic!, phase: "blocked" },
    });
    expect((await post(decision, { action: "retry" })).status).toBe(409);
  });
});

it("keeps an epic going when a small model miscounts the stage or omits the outline", async () => {
  await fixture(async ({ submit, store, nextDecision }) => {
    const child = (epic: Task) =>
      store.tasks().find((t) => t.epicId === epic.id);
    const assigned = async (epic: Task) => {
      await expect
        .poll(() => child(epic)?.state, { timeout: 5000 })
        .toBe("awaiting_approval");
      return { epic: store.task(epic.id), task: child(epic)! };
    };
    // Counted from one: stage 1 of a one-stage outline.
    nextDecision({
      action: "assign",
      summary: "One stage.",
      outline: ["Create the shader"],
      task: {
        title: "Create boss shader",
        agentId: "studio_engineer",
        stage: 1,
        prompt: "Create the boss shader.",
        provider: "local",
      },
    });
    const counted = await assigned(await submit());
    expect(counted.epic.epic).toMatchObject({
      phase: "working",
      outline: ["Create the shader"],
    });
    expect(counted.task.epicStage).toBe(0);
    expect(
      store
        .events(0, counted.epic.id)
        .some((e) => e.kind === "epic.stage_corrected"),
    ).toBe(true);
  });
  await fixture(async ({ submit, store, nextDecision }) => {
    // No outline at all: the assigned subtask becomes the only stage.
    nextDecision({
      action: "assign",
      summary: "Just do it.",
      task: {
        title: "Create boss shader",
        agentId: "studio_engineer",
        stage: 0,
        prompt: "Create the boss shader.",
        provider: "local",
      },
    });
    const epic = await submit();
    await expect
      .poll(() => store.task(epic.id).epic?.phase, { timeout: 5000 })
      .toBe("working");
    expect(store.task(epic.id).epic?.outline).toEqual(["Create boss shader"]);
    expect(store.tasks().find((t) => t.epicId === epic.id)?.epicStage).toBe(0);
  });
});

it("matches a manager's answer to one of the offered agents, or to none", () => {
  const agents = [
    { id: "agent_1b1e", name: "Frontend Developer" },
    { id: "agent_0d2a", name: "Backend Developer" },
    { id: "agent_92e6", name: "QA Tester" },
  ];
  const id = (answer: string) => resolveAgent(answer, agents)?.id;
  expect(id("agent_0d2a")).toBe("agent_0d2a");
  expect(id("AGENT_0D2A")).toBe("agent_0d2a");
  expect(id("QA Tester")).toBe("agent_92e6");
  expect(id("the frontend developer agent")).toBe("agent_1b1e");
  expect(id("agent_92e6 (QA Tester)")).toBe("agent_92e6");
  // Ambiguous or unknown answers match nobody rather than a guess.
  expect(id("Developer")).toBeUndefined();
  expect(id("Security Reviewer")).toBeUndefined();
  expect(id("")).toBeUndefined();
});

it("limits the reply format to the room's agents, also inside a nullable object", () => {
  const format = {
    type: "object",
    properties: {
      task: { type: "object", properties: { agentId: { type: "string" } } },
      assignment: {
        anyOf: [
          { type: "object", properties: { agentId: { type: "string" } } },
          { type: "null" },
        ],
      },
    },
  };
  expect(
    restrictChoice(format, ["task", "agentId"], ["a", "b"]).properties.task
      .properties.agentId,
  ).toEqual({ type: "string", enum: ["a", "b"] });
  expect(
    restrictChoice(format, ["assignment", "agentId"], ["a"]).properties
      .assignment.anyOf[0].properties.agentId.enum,
  ).toEqual(["a"]);
  // The original is not changed.
  expect(format.properties.task.properties.agentId).toEqual({ type: "string" });
});

it("tells the epic manager which agents it may pick and accepts a name for one", async () => {
  await fixture(async ({ submit, store, nextDecision }) => {
    // Capture the reply format sent to the model.
    const real = globalThis.fetch;
    const formats: any[] = [];
    vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
      const body = options?.body ? JSON.parse(String(options.body)) : {};
      if (body.format?.properties?.action) formats.push(body.format);
      return real(url, options);
    });
    nextDecision({
      action: "assign",
      summary: "One stage.",
      outline: ["Create the shader"],
      task: {
        title: "Create boss shader",
        agentId: "Software Engineer",
        stage: 0,
        prompt: "Create the boss shader.",
        provider: "local",
      },
    });
    const epic = await submit();
    await expect
      .poll(() => store.task(epic.id).epic?.phase, { timeout: 5000 })
      .toBe("working");
    const find = () => store.tasks().find((t) => t.epicId === epic.id);
    await expect
      .poll(() => find()?.assignment?.instanceName, { timeout: 5000 })
      .toBe("Software Engineer");
    const child = find()!;
    const offered = formats[0].properties.task.properties.agentId.enum;
    expect(offered).toContain(child.agentInstanceId);
    // The coordinator itself is never offered.
    expect(offered).not.toContain("studio_manager");
  });
  await fixture(async ({ submit, store, nextDecision }) => {
    nextDecision({
      action: "assign",
      summary: "One stage.",
      outline: ["Create the shader"],
      task: {
        title: "Create boss shader",
        agentId: "Shader Wizard",
        stage: 0,
        prompt: "Create the boss shader.",
        provider: "local",
      },
    });
    const epic = await submit();
    await expect
      .poll(() => store.task(epic.id).epic?.phase, { timeout: 5000 })
      .toBe("blocked");
    expect(store.task(epic.id).epic?.summary).toMatch(
      /Shader Wizard.*not one of this room's agents.*Resume epic/,
    );
  });
});
