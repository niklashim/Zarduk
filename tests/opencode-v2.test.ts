import { configureTestTeam } from "./fixtures/configured-team.js";
import { afterEach, expect, it, vi } from "vitest";
import express from "express";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { config } from "../apps/server/src/config.js";
import { Store } from "../apps/server/src/store.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { createApp } from "../apps/server/src/app.js";
import { classify } from "../apps/server/src/router.js";
import { managerResponse } from "../apps/server/src/opencode-v2.js";
import { ndjson } from "../apps/server/src/ndjson.js";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
async function setup(limit?: "before-tools" | "after-tools") {
  const old = { ...config };
  cleanup.push(async () => Object.assign(config, old));
  const dir = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "zarduk-opencode-v2-")),
  );
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  Object.assign(config, {
    executionBackend: "opencode-v2",
    projects: [{ id: "workspace", name: "Fixture", path: dir }],
    bridgeTokenFile: path.join(dir, "token"),
  });
  await writeFile(config.bridgeTokenFile, "private-fixture-token");
  async function listen(app: express.Express) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.on("listening", r));
    cleanup.push(() => new Promise<void>((r) => server.close(() => r())));
    return `http://127.0.0.1:${(server.address() as any).port}`;
  }
  const worker = express();
  worker.use(express.json());
  worker.get("/health", (_req, res) => res.json({ ready: true }));
  worker.use((req, _res, next) => {
    expect(req.headers.authorization).toBe("Bearer private-fixture-token");
    next();
  });
  let connected = false,
    starts = 0,
    workerPrompt: string | undefined;
  worker.get("/connections", (_req, res) =>
    res.json({
      connected,
      version: "2.3.0",
      freeModels: [],
      models: [
        {
          id: "gpt-6.2-sol",
          providerID: "openai",
          enabled: true,
          tools: true,
        },
        {
          id: "gpt-6.1-sol",
          providerID: "openai",
          enabled: true,
          tools: true,
        },
        {
          id: "gpt-5.6-luna-flex",
          providerID: "openai",
          enabled: true,
          tools: true,
          serviceTier: "flex",
        },
      ],
    }),
  );
  worker.post("/reset", (_req, res) => res.json({ stopped: true }));
  worker.post("/runs", (req, res) => {
    starts++;
    workerPrompt = req.body.prompt;
    if (limit && starts === 1) {
      expect(req.body.provider).toBe("cloud");
      res.type("application/x-ndjson").send(
        [
          { type: "started", sessionID: "ses_cloud" },
          { type: "cloud_limit", retryLocal: limit === "before-tools" },
          { type: "exit", code: 1 },
        ]
          .map((row) => JSON.stringify(row))
          .join("\n") + "\n",
      );
      return;
    }
    expect(req.body.provider).toBe(limit ? "local" : "cloud");
    expect(req.body.model).toBe(
      limit ? config.opencodeModel : "openai/gpt-6.2-sol",
    );
    expect(req.body.approveCloudExecution).toBe(!limit);
    expect(req.body.assignment.readOnly).toBe(true);
    res.type("application/x-ndjson").send(
      [
        { type: "started", sessionID: "ses_fixture", pid: null },
        {
          type: "output",
          stream: "stdout",
          text:
            JSON.stringify({ type: "session", sessionID: "ses_fixture" }) +
            "\n",
        },
        {
          type: "output",
          stream: "stdout",
          text:
            JSON.stringify({
              type: "step_finish",
              part: { reason: "stop", tokens: { input: 17, output: 4 } },
            }) + "\n",
        },
        { type: "exit", code: 0, source: "opencode-session" },
      ]
        .map((v) => JSON.stringify(v))
        .join("\n") + "\n",
    );
  });
  config.workerUrl = await listen(worker);
  if (limit) {
    const ollama = express();
    ollama.get(["/api/tags", "/api/ps"], (_req, res) =>
      res.json({ models: [{ name: config.opencodeModel }] }),
    );
    ollama.post("/api/show", (_req, res) =>
      res.json({ capabilities: ["tools"] }),
    );
    config.ollamaUrl = await listen(ollama);
  }
  const store = new Store(":memory:");
  cleanup.push(async () => store.close());
  const manager = new TaskManager(store);
  cleanup.push(() => manager.shutdown());
  configureTestTeam(store);
  const url = await listen(createApp(store, manager).app);
  const post = (endpoint: string, body: unknown) =>
    fetch(url + "/api" + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  return {
    worker,
    store,
    manager,
    post,
    url,
    get starts() {
      return starts;
    },
    get workerPrompt() {
      return workerPrompt;
    },
    connect() {
      connected = true;
    },
  };
}

it("keeps Studio available while startup waits for OpenCode to confirm stop", async () => {
  const previous = config.executionBackend;
  config.executionBackend = "opencode-v2";
  const store = new Store(":memory:");
  const manager = new TaskManager(store);
  const worker = vi.spyOn(manager, "worker");
  worker.mockRejectedValueOnce(
    Error("OpenCode stop unconfirmed; executor remains locked"),
  );
  worker.mockImplementation(async () => Response.json({ stopped: true }));
  vi.useFakeTimers();
  const task = store.create(
    {
      projectId: "workspace",
      title: "Run interrupted by restart",
      prompt: "Review the workspace.",
      provider: "local",
    },
    "fixture",
    "running",
  );
  try {
    await manager.recover();
    expect(manager.queueHold).toContain("Waiting for OpenCode");
    expect(store.task(task.id).state).toBe("running");
    manager.pump();
    expect(worker).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.task(task.id).state).toBe("interrupted");
    expect(manager.queueHold).toBeUndefined();
    expect(worker.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      "/reset",
      "/reset",
    ]);
  } finally {
    await manager.shutdown();
    store.close();
    vi.useRealTimers();
    config.executionBackend = previous;
  }
});

it("OpenCode subscription requires its own connection and a fresh execution approval, including old manual handoffs", async () => {
  const f = await setup();
  const response = await f.post("/org/tasks", {
    projectId: "workspace",
    departmentId: "studio",
    agentInstanceId: "studio_reviewer",
    title: "Subscription fixture",
    prompt: "Review the architecture. Read only.",
    provider: "cloud",
  });
  expect(response.status).toBe(201);
  const task = await response.json();
  expect(task.executionTool).toBe("opencode");
  expect(task.state).toBe("awaiting_approval");
  expect((await f.post("/codex/config", { enabled: true })).status).toBe(409);
  expect(f.starts).toBe(0);
  f.connect();
  expect((await f.post("/codex/config", { enabled: true })).status).toBe(200);
  f.store.patch(task.id, {
    approvalDecision: "approved_handoff",
    model: "openai/gpt-5.6-luna-flex",
    handoff:
      "# Prepared only; task has not run.\ncodex exec --sandbox read-only",
  });
  f.store.transition(task.id, "blocked");
  f.manager.pump();
  await new Promise((r) => setTimeout(r, 30));
  expect(f.starts).toBe(0);
  expect((await f.post(`/tasks/${task.id}/approve-execution`, {})).status).toBe(
    400,
  );
  expect(
    (
      await f.post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(200);
  const until = Date.now() + 5000;
  while (
    !["completed", "failed"].includes(f.store.task(task.id).state) &&
    Date.now() < until
  )
    await new Promise((r) => setTimeout(r, 20));
  expect(
    f.store.task(task.id),
    JSON.stringify(f.store.events(0, task.id)),
  ).toMatchObject({
    state: "completed",
    executionTool: "opencode",
    model: "openai/gpt-6.2-sol",
    sessionId: "ses_fixture",
    usage: { source: "opencode", inputTokens: 17, outputTokens: 4 },
  });
  expect(f.starts).toBe(1);
  expect(
    (
      await f.post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(409);
  await f.manager.recover();
  expect(f.starts).toBe(1);
});

it("manager classification through OpenCode reports the actual fallback model without executing a task", async () => {
  const f = await setup();
  f.worker.post("/manager", (req, res) => {
    expect(req.body.prompt).toContain("Return JSON only matching this schema");
    expect(req.body.messages[0].role).toBe("system");
    res.json({
      text: '```json\n{"provider":"LOCAL","agentId":"reviewer","reason":"Small review"}\n```',
      model: "ollama/fixture",
      inference: "local",
      fallback: "Free manager rate limited",
    });
  });
  const result = await classify("workspace", "Review a description", [
    { id: "reviewer", description: "Reviews" } as any,
  ]);
  expect(result).toMatchObject({
    provider: "local",
    agentId: "reviewer",
    model: "ollama/fixture",
  });
  expect(result.reason).toContain("Free manager rate limited");
  expect(f.starts).toBe(0);
});

it("manager chat is streamed from the gateway, and structured replies are not", async () => {
  await setup().then((f) =>
    f.worker.post("/manager", (req, res) => {
      if (!req.body.stream) {
        res.json({ text: "{}", model: "ollama/fixture", inference: "local" });
        return;
      }
      res.setHeader("Content-Type", "application/x-ndjson");
      res.write(JSON.stringify({ message: { content: "Hel" } }) + "\n");
      res.write(JSON.stringify({ message: { content: "lo" } }) + "\n");
      res.end(
        JSON.stringify({ done: true, done_reason: "stop", model: "ollama/m" }) +
          "\n",
      );
    }),
  );
  const read = async (payload: Parameters<typeof managerResponse>[0]) => {
    const chunks: any[] = [];
    const response = await managerResponse(payload);
    for await (const chunk of ndjson(response.body!)) chunks.push(chunk);
    return chunks;
  };
  const chat = await read({ model: "m", stream: true, messages: [] });
  expect(chat.map((chunk) => chunk.message?.content || "")).toEqual([
    "Hel",
    "lo",
    "",
  ]);
  expect(chat[2]).toMatchObject({ done: true, model: "ollama/m" });
  const structured = await read({
    model: "m",
    stream: true,
    format: { type: "object" },
    messages: [],
  });
  expect(structured).toHaveLength(1);
  expect(structured[0].message.content).toBe("{}");
});

it("tells the worker whether the manager may continue locally at a cloud limit", async () => {
  const f = await setup();
  const seen: unknown[] = [];
  f.worker.post("/manager", (req, res) => {
    seen.push(req.body.allowLocalFallback);
    res.json({ text: "ok", model: "ollama/fixture", inference: "local" });
  });
  await managerResponse({ model: "m", messages: [] });
  await f.post("/automation", { localFallback: true });
  await managerResponse({ model: "m", messages: [] });
  await f.post("/automation", { localFallback: false });
  await managerResponse({ model: "m", stream: true, messages: [] });
  // Off unless the owner opted in, for plain and streamed calls alike.
  expect(seen).toEqual([false, true, false]);
});

it("empty manager answers fail clearly and cannot launch a task", async () => {
  const f = await setup();
  f.worker.post("/manager", (_req, res) =>
    res.json({ text: "", model: "ollama/fixture", inference: "local" }),
  );
  await expect(
    classify("workspace", "Review", [
      { id: "reviewer", description: "Reviews" } as any,
    ]),
  ).rejects.toThrow(/no final text; no task was launched/);
  expect(f.starts).toBe(0);
});

it("manager routing and specialist execution require separate approvals and preserve a long plan", async () => {
  const f = await setup();
  const org = await (await fetch(f.url + "/api/org")).json();
  const pm = org.instances.find((a: any) => a.id === "studio_manager");
  expect(
    (
      await f.post(`/org/instances/${pm.id}/configure`, {
        instance: { ...pm, managerCodex: true },
      })
    ).status,
  ).toBe(200);
  const longPlan = {
    summary: "Review requested scope. ".repeat(380).trimEnd(),
    steps: [
      "Inspect supplied text. ".repeat(400).trimEnd(),
      "Report findings and include this final handoff note.",
    ],
    validation: ["Confirm scope remains read-only"],
  };
  const ollama = express();
  ollama.use(express.json());
  ollama.get("/api/tags", (_q, r) =>
    r.json({ models: [{ name: config.ollamaModel }] }),
  );
  ollama.post("/api/show", (_q, r) => r.json({}));
  ollama.post("/api/chat", (q, r) => {
    expect(q.body.options.num_predict).toBe(8192);
    expect(q.body.options.num_ctx).toBeGreaterThan(q.body.options.num_predict);
    expect(q.body.messages[0].content).toContain(
      "Zarduk runs one assigned specialist for this task",
    );
    expect(q.body.messages[0].content).toContain(
      "Do not add a second approval or a handoff requirement from the profile",
    );
    r.json({
      done: true,
      done_reason: "stop",
      message: {
        content: JSON.stringify(longPlan),
      },
      prompt_eval_count: 12,
      eval_count: 9,
    });
  });
  const modelServer = ollama.listen(0, "127.0.0.1");
  await new Promise<void>((r) => modelServer.once("listening", r));
  cleanup.push(() => new Promise<void>((r) => modelServer.close(() => r())));
  config.ollamaUrl = `http://127.0.0.1:${(modelServer.address() as any).port}`;
  let routes = 0;
  f.worker.post("/manager", (q, r) => {
    routes++;
    expect(q.body.approvedManagerModel).toBe("openai/gpt-6.2-sol");
    r.json({
      text: JSON.stringify({
        provider: "CLOUD",
        agentId: "studio_reviewer",
        reason: "Reviewer matches the instructions",
      }),
      model: "openai/gpt-6.2-sol",
      inference: "cloud",
    });
  });
  const request = {
    requestId: crypto.randomUUID(),
    projectId: "workspace",
    departmentId: "studio",
    executionMode: "codex",
    prompt: "Review the supplied text. Read-only.",
  };
  const response = await f.post("/studio/requests", request);
  expect(response.status).toBe(202);
  const task = await response.json();
  expect(task).toMatchObject({
    state: "awaiting_approval",
    approvalType: "manager",
  });
  expect((await (await f.post("/studio/requests", request)).json()).id).toBe(
    task.id,
  );
  expect(
    (
      await f.post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(409);
  expect(
    (await f.post(`/tasks/${task.id}/approve`, { approveCloudHandoff: true }))
      .status,
  ).toBe(409);
  const approval = { model: "openai/gpt-6.2-sol", approveManagerCodex: true };
  expect(
    (await f.post(`/tasks/${task.id}/approve-manager`, approval)).status,
  ).toBe(409);
  expect(routes).toBe(0);
  f.connect();
  expect((await f.post("/codex/config", { enabled: true })).status).toBe(200);
  expect(
    (
      await f.post(`/tasks/${task.id}/approve-manager`, {
        ...approval,
        model: "openai/gpt-6.1-sol",
      })
    ).status,
  ).toBe(409);
  expect(
    (await f.post(`/tasks/${task.id}/approve-manager`, approval)).status,
  ).toBe(200);
  expect(
    (await f.post(`/tasks/${task.id}/approve-manager`, approval)).status,
  ).toBe(409);
  const until = Date.now() + 5000;
  while (
    f.store.task(task.id).state !== "awaiting_approval" &&
    Date.now() < until
  )
    await new Promise((r) => setTimeout(r, 20));
  const ready = f.store.task(task.id);
  expect(ready.intake?.plan).toEqual(longPlan);
  expect(ready.intake?.managerApproval?.model).toBe("openai/gpt-6.2-sol");
  expect(ready.approvalType).toBe("cloud");
  expect(routes).toBe(1);
  expect(ready.agentInstanceId).toBe("studio_reviewer");
  expect(ready.startedAt).toBeNull();
  expect(f.starts).toBe(0);
  // An already saved plan from the older UI must also hand off cleanly.
  f.store.patch(task.id, {
    prompt: `${request.prompt}\n\nProposed specialist plan (execute only after owner approval)`,
  });
  expect(
    (
      await f.post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(200);
  const done = Date.now() + 5000;
  while (f.store.task(task.id).state !== "completed" && Date.now() < done)
    await new Promise((r) => setTimeout(r, 20));
  expect(f.store.task(task.id).state).toBe("completed");
  expect(f.starts).toBe(1);
  expect(f.workerPrompt).toContain(`OWNER REQUEST:\n${request.prompt}`);
  expect(f.workerPrompt!.length).toBeGreaterThan(16000);
  expect(f.workerPrompt).toContain(longPlan.summary);
  expect(f.workerPrompt).toContain(longPlan.steps[0]);
  expect(f.workerPrompt).toContain(longPlan.steps[1]);
  expect(f.workerPrompt).not.toContain("execute only after owner approval");
});

it.each([
  ["before-tools", false],
  ["after-tools", false],
  ["before-tools", true],
  ["after-tools", true],
] as const)(
  "handles a cloud usage limit %s (continue locally: %s)",
  async (limit, optIn) => {
    const f = await setup(limit);
    f.connect();
    await f.post("/codex/config", { enabled: true });
    // Continuing on the local model is off until the owner turns it on.
    expect(await (await fetch(f.url + "/api/automation")).json()).toMatchObject(
      {
        localFallback: false,
      },
    );
    if (optIn)
      expect(
        (await f.post("/automation", { localFallback: true })).status,
      ).toBe(200);
    const created = await f.post("/org/tasks", {
      projectId: "workspace",
      departmentId: "studio",
      agentInstanceId: "studio_reviewer",
      title: "Review",
      prompt: "Review the project",
      provider: "cloud",
    });
    expect(created.status).toBe(201);
    const { id } = await created.json();
    expect(
      (
        await f.post("/tasks/" + id + "/approve-execution", {
          approveCloudExecution: true,
        })
      ).status,
    ).toBe(200);
    const deadline = Date.now() + 6000;
    while (
      !["completed", "failed"].includes(f.store.task(id).state) &&
      Date.now() < deadline
    )
      await new Promise((r) => setTimeout(r, 20));
    const task = f.store.task(id);
    if (!optIn) {
      expect(task).toMatchObject({
        state: "failed",
        provider: "cloud",
        error: expect.stringContaining(
          limit === "after-tools" ? "partial run" : "Retry in Local",
        ),
      });
      expect(task.error).toContain("Continue on the local model");
      expect(f.starts).toBe(1);
      return;
    }
    expect(task).toMatchObject({
      state: "completed",
      provider: "local",
      model: config.opencodeModel,
      sessionId: "ses_fixture",
    });
    expect(task.localFallbackRunId).toBeTruthy();
    expect(f.starts).toBe(2);
    // A run that had already started work is told to continue from the files.
    expect(!!task.resumedAfterCloudLimit).toBe(limit === "after-tools");
    expect(f.workerPrompt!.includes("CONTINUE:")).toBe(limit === "after-tools");
  },
);
