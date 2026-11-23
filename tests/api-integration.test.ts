import { afterAll, beforeAll, expect, it } from "vitest";
import express from "express";
import { mkdtemp, rm, writeFile, realpath, symlink } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import type { Server } from "node:http";
import { Store } from "../apps/server/src/store.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { createApp } from "../apps/server/src/app.js";
import { config } from "../apps/server/src/config.js";
import type { Task } from "../packages/shared/src/types.js";

// These are explicitly test-only protocol fixtures. Production always uses real providers.
let server: Server,
  provider: Server,
  url: string,
  store: Store,
  dir: string,
  close: () => void,
  manager: TaskManager;
let workerStarts = 0,
  workerStops = 0,
  activeWorkers = 0,
  maxWorkers = 0;
const pending = new Map<string, express.Response>();
let unconfirmedStop: string | undefined;
async function listen(app: express.Express) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.on("listening", r));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeAll(async () => {
  config.legacyGodot = true;
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "studio-api-")));
  config.projects = [{ id: "sandbox", name: "Test sandbox", path: dir }];
  config.bridgeTokenFile = path.join(dir, "bridge-token");
  await writeFile(config.bridgeTokenFile, "fixture-only-token");
  const mock = express();
  mock.use(express.json());
  mock.get("/api/tags", (_req, res) =>
    res.json({ models: [{ name: "qwen3.5:4b" }] }),
  );
  mock.get("/health", (_req, res) =>
    res.json({ status: "online", version: "1.19.5" }),
  );
  mock.post("/reset", (_req, res) => {
    for (const response of pending.values()) response.end();
    pending.clear();
    res.json({ stopped: true });
  });
  mock.post("/api/chat", async (req, res) => {
    expect(req.body.model).toBe("qwen3.5:4b");
    expect(req.body.think).toBe(false);
    res.setHeader("Content-Type", "application/x-ndjson");
    if (req.body.format?.properties?.tasks) {
      const base = {
        priority: 50,
        risk: "low",
        reason: "Test-only plan",
        provider: "local",
        agentId: "dev_gameplay",
        executionTool: "opencode",
        dependencies: [],
      };
      const tasks = [
        { ...base, title: "Fixture held coding", prompt: "hold", priority: 10 },
        {
          ...base,
          title: "Fixture QA",
          prompt: "Validate project",
          agentId: "dev_qa",
          executionTool: "godot",
          dependencies: [0],
          priority: 100,
        },
        {
          ...base,
          title: "Fixture cloud",
          prompt: "Implement navigation",
          agentId: "dev_world",
          provider: "cloud",
          executionTool: "codex",
        },
      ];
      res.end(
        JSON.stringify({
          message: { content: JSON.stringify({ tasks }) },
          done: true,
          done_reason: "stop",
        }) + "\n",
      );
      return;
    }
    if (req.body.format) {
      res.end(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              provider: "LOCAL",
              agentId: "local_coder",
              reason:
                "Test-only recommendation, corrected by policy for complex tasks.",
            }),
          },
          done: true,
          done_reason: "stop",
        }) + "\n",
      );
      return;
    }
    res.write(
      JSON.stringify({ message: { content: "Fixture " }, done: false }) + "\n",
    );
    await sleep(15);
    res.end(
      JSON.stringify({ message: { content: "response." }, done: true }) + "\n",
    );
  });
  const validations: import("../packages/shared/src/types.js").ValidationResult[] =
    [];
  mock.post("/validations", (req, res) => {
    const row = {
      id: crypto.randomUUID(),
      projectId: req.body.projectId,
      state: "running" as const,
      exitCode: null,
      output: "Fixture-only Godot output",
      error: null,
      version: "fixture-only",
      scope: "Protocol fixture, not a real Godot check",
      startedAt: new Date().toISOString(),
      finishedAt: null,
    } as import("../packages/shared/src/types.js").ValidationResult;
    validations.push(row);
    res.status(202).json(row);
    setTimeout(() => {
      if (row.state === "running") {
        row.state = "completed";
        row.exitCode = 0;
        row.finishedAt = new Date().toISOString();
      }
    }, 100);
  });
  mock.get("/validations", (_req, res) => res.json(validations));
  mock.post("/validations/:id/cancel", (req, res) => {
    const row = validations.find((v) => v.id === req.params.id);
    if (row) {
      row.state = "cancelled";
      row.finishedAt = new Date().toISOString();
    }
    res.json({ requested: true });
  });
  mock.post("/runs", async (req, res) => {
    workerStarts++;
    activeWorkers++;
    maxWorkers = Math.max(maxWorkers, activeWorkers);
    res.setHeader("Content-Type", "application/x-ndjson");
    res.flushHeaders();
    const send = (value: unknown) => res.write(JSON.stringify(value) + "\n");
    send({ type: "started", pid: 123 });
    if (req.body.prompt === "lose stop confirmation") {
      unconfirmedStop = req.body.id;
      send({
        type: "worker_error",
        message: "Session timed out",
        stopUnconfirmed: true,
      });
      activeWorkers--;
      res.end();
      return;
    }
    if (req.body.prompt === "hold") {
      pending.set(req.body.id, res);
      res.on("close", () => activeWorkers--);
      return;
    }
    await sleep(20);
    await writeFile(path.join(dir, "result.gd"), String(workerStarts));
    send({
      type: "output",
      stream: "stdout",
      text:
        JSON.stringify({
          type: "step_finish",
          sessionID: "fixture-session",
          part: {
            reason: req.body.prompt === "incomplete" ? "length" : "stop",
          },
        }) + "\n",
    });
    if (req.body.prompt === "provider-error")
      send({
        type: "output",
        stream: "stdout",
        text:
          JSON.stringify({
            type: "error",
            error: { message: "Provider unavailable" },
          }) + "\n",
      });
    send({ type: "exit", code: 0 });
    activeWorkers--;
    res.end();
  });
  mock.delete("/runs/:id", (req, res) => {
    workerStops++;
    if (req.params.id === unconfirmedStop) {
      res.json({ stopped: false });
      return;
    }
    const response = pending.get(req.params.id);
    if (response) {
      response.end(
        JSON.stringify({ type: "exit", code: null, signal: "SIGTERM" }) + "\n",
      );
      pending.delete(req.params.id);
    }
    res.json({ stopped: true });
  });
  const fixture = await listen(mock);
  provider = fixture.server;
  config.ollamaUrl = fixture.url;
  config.bridgeUrl = fixture.url;
  config.workerUrl = fixture.url;
  store = new Store(path.join(dir, "test.sqlite"));
  manager = new TaskManager(store, fixture.url);
  await manager.recover();
  const app = createApp(store, manager);
  close = app.close;
  const live = await listen(app.app);
  server = live.server;
  url = live.url;
});
afterAll(async () => {
  close();
  await manager.shutdown();
  await new Promise<void>((r) => server.close(() => r()));
  await new Promise<void>((r) => provider.close(() => r()));
  store.close();
  await rm(dir, { recursive: true, force: true });
});
async function request(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await fetch(
    url + path,
    body === undefined
      ? { headers }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        },
  );
  return { status: response.status, value: await response.json() };
}
const taskBody = (prompt: string) => ({
  projectId: "sandbox",
  title: `Test ${prompt}`,
  prompt,
  provider: "local",
});
async function create(prompt: string): Promise<Task> {
  const r = await request("/api/tasks", taskBody(prompt));
  expect(r.status).toBe(201);
  return r.value;
}
async function waitState(id: string, state: string) {
  await expect.poll(() => store.task(id).state).toBe(state);
}
it("rejects foreign origins, DNS rebinding, unallowlisted projects and command injection fields", async () => {
  expect(
    (
      await request("/api/tasks", taskBody("x"), {
        Origin: "https://evil.example",
      })
    ).status,
  ).toBe(403);
  const rebinding = await new Promise<number>((resolve) => {
    http.get(
      url + "/api/state",
      { headers: { Host: "evil.example" } },
      (res) => {
        res.resume();
        resolve(res.statusCode!);
      },
    );
  });
  expect(rebinding).toBe(403);
  expect(
    (await request("/api/tasks", { ...taskBody("x"), projectId: "../escape" }))
      .status,
  ).toBe(400);
  expect(
    (
      await request("/api/tasks", {
        ...taskBody("x"),
        command: "echo injected",
      })
    ).status,
  ).toBe(400);
  expect(workerStarts).toBe(0);
});
it("classifies through direct Ollama, enforces cloud policy, and never executes cloud tasks after handoff approval", async () => {
  const starts = workerStarts;
  const r = await request("/api/route", {
    projectId: "sandbox",
    prompt: "Repair a complex multi-file navigation bug",
  });
  expect(r.status).toBe(200);
  expect(r.value).toMatchObject({
    provider: "cloud",
    modelProvider: "local",
    agentId: "dev_gameplay",
    policyOverride: true,
  });
  expect(
    (
      await request("/api/tasks", {
        ...taskBody(r.value.prompt),
        proposalId: r.value.id,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await request("/api/tasks", {
        ...taskBody("changed"),
        provider: "cloud",
        proposalId: r.value.id,
      })
    ).status,
  ).toBe(409);
  const cloud = await request("/api/tasks", {
    ...taskBody(r.value.prompt),
    provider: "cloud",
    proposalId: r.value.id,
  });
  expect(cloud.value.state).toBe("awaiting_approval");
  expect(cloud.value.agentId).toBe("dev_gameplay");
  expect(
    (
      await request(`/api/tasks/${cloud.value.id}/approve`, {
        approveCloudHandoff: false,
      })
    ).status,
  ).toBe(400);
  const approved = await request(`/api/tasks/${cloud.value.id}/approve`, {
    approveCloudHandoff: true,
  });
  expect(approved.value.state).toBe("blocked");
  expect(approved.value.handoff).toContain("codex exec");
  expect(approved.value.approvedAt).toBeTruthy();
  expect(
    (
      await request(`/api/tasks/${cloud.value.id}/approve`, {
        approveCloudHandoff: true,
      })
    ).status,
  ).toBe(409);
  expect(workerStarts).toBe(starts);
});
it("requires checkpoint consent for high risk modifications and validates specialist names", async () => {
  expect(
    (await request("/api/tasks", { ...taskBody("small change"), risk: "high" }))
      .status,
  ).toBe(409);
  expect(
    (
      await request("/api/tasks", {
        ...taskBody("small change"),
        agentId: "unknown_agent",
      })
    ).status,
  ).toBe(400);
});
it("persists a streamed chat from the Ollama protocol", async () => {
  const r = await request("/api/chat", {
    projectId: "sandbox",
    content: "Help plan an NPC",
  });
  expect(r.status).toBe(202);
  await expect.poll(() => store.messages().at(-1)?.state).toBe("completed");
  expect(store.messages().at(-1)?.content).toBe("Fixture response.");
  expect((await request("/api/state")).value.messages).toHaveLength(2);
});
it("serializes editing tasks, records session/exit/file changes, and streams replayable events", async () => {
  const a = await create("first");
  const b = await create("second");
  await waitState(a.id, "completed");
  await waitState(b.id, "completed");
  expect(maxWorkers).toBe(1);
  expect(store.task(a.id)).toMatchObject({
    sessionId: "fixture-session",
    exitCode: 0,
    changes: expect.arrayContaining([{ path: "result.gd", kind: "added" }]),
  });
  const last = store.events().at(-2)!.id;
  const abort = new AbortController();
  const live = new AbortController();
  const initial = await fetch(`${url}/api/events?replay=live`, {
    signal: live.signal,
  });
  const first = await initial.body!.getReader().read();
  live.abort();
  expect(new TextDecoder().decode(first.value)).toBe(
    "event: connected\ndata: {}\n\n",
  );
  const response = await fetch(`${url}/api/events?replay=live`, {
    headers: { "Last-Event-ID": String(last) },
    signal: abort.signal,
  });
  const reader = response.body!.getReader();
  const { value } = await reader.read();
  abort.abort();
  expect(new TextDecoder().decode(value)).toContain(`id: ${last + 1}`);
});
it("cancels queued tasks without launch and waits for worker exit before active cancellation completes", async () => {
  const a = await create("hold");
  await expect.poll(() => pending.has(a.id)).toBe(true);
  const b = await create("never-start");
  const count = workerStarts;
  expect((await request(`/api/tasks/${b.id}/cancel`, {})).status).toBe(200);
  await waitState(b.id, "cancelled");
  expect(workerStarts).toBe(count);
  expect((await request(`/api/tasks/${a.id}/cancel`, {})).status).toBe(200);
  await waitState(a.id, "cancelled");
  expect(workerStops).toBeGreaterThan(0);
  expect(pending.size).toBe(0);
});
it("holds the execution queue after a lost stop acknowledgement and resumes after confirmation", async () => {
  const timedOut = await create("lose stop confirmation");
  try {
    await waitState(timedOut.id, "failed");
    const starts = workerStarts;
    const next = await create("work after confirmed stop");
    await expect
      .poll(() => store.task(next.id).queueReason)
      .toContain("Waiting for OpenCode to confirm");
    expect(store.task(next.id).state).toBe("queued");
    expect(workerStarts).toBe(starts);
    unconfirmedStop = undefined;
    await expect
      .poll(() => store.task(next.id).state, { timeout: 7500 })
      .toBe("completed");
    expect(store.task(next.id).queueReason).toBeNull();
    expect(workerStarts).toBe(starts + 1);
    expect(store.task(timedOut.id).state).toBe("failed");
    expect(
      store
        .events(0, timedOut.id)
        .some((event) => event.kind === "queue.recovered"),
    ).toBe(true);
  } finally {
    unconfirmedStop = undefined;
  }
}, 10000);
it("treats a provider error as failure even when CLI exit code is zero; retry preserves original", async () => {
  const task = await create("provider-error");
  await waitState(task.id, "failed");
  expect(store.task(task.id).error).toContain("Provider unavailable");
  const retried = await request(`/api/tasks/${task.id}/retry`, {});
  expect(retried.status).toBe(201);
  expect(retried.value.id).not.toBe(task.id);
  const repeated = await request(`/api/tasks/${task.id}/retry`, {});
  expect(repeated.status).toBe(200);
  expect(repeated.value.id).toBe(retried.value.id);
  await waitState(retried.value.id, "failed");
  expect(store.task(task.id).state).toBe("failed");
});
it("fails incomplete steps and sandbox preflight without looping or blocking later tasks", async () => {
  const incomplete = await create("incomplete");
  await waitState(incomplete.id, "failed");
  expect(store.task(incomplete.id).error).toContain("without a completed step");
  await symlink("/tmp", path.join(dir, "escape"));
  const starts = workerStarts;
  const bad = await create("bad-sandbox");
  await waitState(bad.id, "failed");
  expect(store.task(bad.id).error).toContain("Symlinks");
  expect(store.task(bad.id).changeError).toContain("pre-run snapshot");
  expect(workerStarts).toBe(starts);
  await rm(path.join(dir, "escape"));
  const next = await create("after-preflight-error");
  await waitState(next.id, "completed");
});
it("persists per-Dev model settings and supports legacy input without confusing project configuration", async () => {
  const agents = await request("/api/agents/sandbox");
  expect(agents.value).toHaveLength(7);
  expect(
    (
      await request("/api/agents/sandbox/dev_world/model", {
        model: "missing-model",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await request("/api/agents/sandbox/dev_world/model", {
        model: "qwen3.5:4b",
      })
    ).status,
  ).toBe(200);
  const legacy = await request("/api/tasks", {
    ...taskBody("small review"),
    agentId: "room_world",
    provider: "cloud",
  });
  expect(legacy.value).toMatchObject({
    agentId: "dev_world",
    legacyAgentId: "room_world",
    state: "awaiting_approval",
  });
  expect(
    (await request(`/api/tasks/${legacy.value.id}/reject`, { reject: true }))
      .value,
  ).toMatchObject({ state: "cancelled", approvalDecision: "rejected" });
});
it("creates a reviewed persistent plan, starts only eligible tasks, and rejects duplicate activation", async () => {
  const p = await request("/api/plans", {
    projectId: "sandbox",
    request:
      "Implement one bounded helper, then validate it, and propose navigation work",
  });
  expect(p.status).toBe(201);
  expect(p.value.state).toBe("draft");
  const before = workerStarts;
  expect(
    (
      await request(`/api/plans/${p.value.id}/activate`, {
        approveLocalEdits: false,
      })
    ).status,
  ).toBe(400);
  const activated = await request(`/api/plans/${p.value.id}/activate`, {
    approveLocalEdits: true,
    validateAfter: false,
  });
  expect(activated.status).toBe(201);
  const [first, qa, cloud] = activated.value.taskIds;
  await expect.poll(() => pending.has(first)).toBe(true);
  expect(store.task(qa).state).toBe("waiting_dependency");
  expect(store.task(cloud).state).toBe("awaiting_approval");
  expect(workerStarts).toBe(before + 1);
  expect(
    (
      await request(`/api/plans/${p.value.id}/activate`, {
        approveLocalEdits: true,
      })
    ).status,
  ).toBe(409);
  await request(`/api/tasks/${first}/cancel`, {});
  await waitState(first, "cancelled");
  expect(store.task(qa).state).toBe("waiting_dependency");
});
it("links actual protocol QA output to tasks and records review without altering workspace contents", async () => {
  const r = await request("/api/tasks", {
    ...taskBody("QA fixture"),
    agentId: "dev_qa",
    executionTool: "godot",
  });
  expect(r.status).toBe(201);
  await waitState(r.value.id, "completed");
  expect(store.task(r.value.id).validation).toMatchObject({
    state: "completed",
    version: "fixture-only",
    exitCode: 0,
  });
  const t = await create("diff-review");
  await waitState(t.id, "completed");
  expect(
    store.task(t.id).diffs?.find((d) => d.path === "result.gd")?.patch,
  ).toContain("diff --git");
  const before = await import("node:fs/promises").then((fs) =>
    fs.readFile(path.join(dir, "result.gd"), "utf8"),
  );
  expect(
    (await request(`/api/tasks/${t.id}/review`, { decision: "accepted" })).value
      .reviewState,
  ).toBe("accepted");
  expect(
    await import("node:fs/promises").then((fs) =>
      fs.readFile(path.join(dir, "result.gd"), "utf8"),
    ),
  ).toBe(before);
});
it("waits for active work to stop before shutdown and records interruption", async () => {
  const task = await create("hold");
  await expect.poll(() => pending.has(task.id)).toBe(true);
  await manager.shutdown();
  expect(store.task(task.id).state).toBe("interrupted");
  expect(pending.size).toBe(0);
});
