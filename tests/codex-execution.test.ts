import { configureTestTeam } from "./fixtures/configured-team.js";
import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import express from "express";
import { CodexExecutor } from "../scripts/codex-executor.mjs";
import { Store } from "../apps/server/src/store.js";
import { createApp } from "../apps/server/src/app.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { config } from "../apps/server/src/config.js";
import { taskTokens, taskDuration } from "../apps/web/src/task-metrics.js";
import type { Task } from "../packages/shared/src/types.js";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(test: () => boolean) {
  const end = Date.now() + 6000;
  while (!test()) {
    if (Date.now() > end) throw Error("Fixture deadline");
    await sleep(20);
  }
}
async function dir() {
  const d = await mkdtemp(path.join(os.tmpdir(), "zarduk-cloud-"));
  cleanups.push(() => rm(d, { force: true, recursive: true }));
  await writeFile(
    path.join(d, "projects.json"),
    JSON.stringify([{ id: "workspace", path: d }]),
  );
  return d;
}

it("native adapter pins read-only sandbox, stdin prompt and workspace; rejects duplicate and concurrent execution", async () => {
  const d = await dir();
  const calls: any[] = [];
  const executor = new CodexExecutor(d, ((file, args, options) => {
    calls.push({ file, args, options });
    return spawn(
      process.execPath,
      [
        "-e",
        'process.stdin.resume(); process.stdin.on("end",()=>setTimeout(()=>{console.log(JSON.stringify({type:"turn.completed",usage:{input_tokens:12,output_tokens:3}}));},100));',
      ],
      { ...options, env: process.env },
    );
  }) as typeof spawn);
  await executor.init();
  cleanups.push(() => executor.reset());
  const id = randomUUID(),
    input = {
      id,
      projectId: "workspace",
      prompt: "Review only. $(never run this as shell)",
      approveCloudExecution: true,
      readOnly: true,
    };
  await expect(executor.start({ ...input, readOnly: false })).rejects.toThrow(
    /read-only/,
  );
  await expect(
    executor.start({ ...input, command: "touch bad" }),
  ).rejects.toThrow();
  await executor.start(input);
  await expect(executor.start({ ...input, id: randomUUID() })).rejects.toThrow(
    /busy/,
  );
  await until(() => executor.view(id).state !== "running");
  expect(executor.view(id).state).toBe("completed");
  expect(calls[0].file).toBe("codex");
  expect(calls[0].args).toContain("--ignore-user-config");
  expect(calls[0].args).toContain('default_permissions="zarduk-readonly"');
  expect(calls[0].args).toContain(
    "permissions.zarduk-readonly.network.enabled=false",
  );
  expect(calls[0].args).not.toContain("--sandbox");
  expect(calls[0].args.at(-1)).toBe("-");
  expect(calls[0].args).not.toContain(input.prompt);
  await expect(executor.start(input)).rejects.toThrow(/already submitted/);
  const recovered = new CodexExecutor(d);
  await recovered.init();
  await expect(recovered.start(input)).rejects.toThrow(/already submitted/);
});
it("native cancellation stops its actual fixture process and timeout reports failure", async () => {
  const d = await dir();
  const launch = ((_file, args, opts) =>
    spawn(
      process.execPath,
      ["-e", "process.stdin.resume(); setInterval(()=>{},1000)"],
      { ...opts, env: process.env },
    )) as typeof spawn;
  const executor = new CodexExecutor(d, launch, 2000);
  await executor.init();
  cleanups.push(() => executor.reset());
  const id = randomUUID();
  await executor.start({
    id,
    projectId: "workspace",
    prompt: "Analyze",
    readOnly: true,
    approveCloudExecution: true,
  });
  await executor.cancel(id);
  expect(executor.view(id).state).toBe("cancelled");
  const timed = new CodexExecutor(d, launch, 30);
  await timed.init();
  cleanups.push(() => timed.reset());
  const tid = randomUUID();
  await timed.start({
    id: tid,
    projectId: "workspace",
    prompt: "Analyze",
    readOnly: true,
    approveCloudExecution: true,
  });
  await until(() => timed.view(tid).state !== "running");
  expect(timed.view(tid).error).toMatch(/timeout/);
});
it("unconfirmed native crash fails closed instead of replaying or clearing a live process", async () => {
  const d = await dir();
  await writeFile(
    path.join(d, "codex-runs.json"),
    JSON.stringify([{ id: randomUUID(), state: "running" }]),
  );
  const executor = new CodexExecutor(d);
  await executor.init();
  await expect(executor.reset()).rejects.toThrow(/unconfirmed/);
  await expect(
    executor.start({
      id: randomUUID(),
      projectId: "workspace",
      prompt: "Analyze",
      readOnly: true,
      approveCloudExecution: true,
    }),
  ).rejects.toThrow(/busy/);
});
it("cloud API enforces connector enablement, immutable approval, single execution, real events/usage and restart recovery", async () => {
  const d = await dir();
  config.projects = [{ id: "workspace", name: "Fixture", path: d }];
  config.legacyGodot = false;
  config.bridgeTokenFile = path.join(d, "token");
  await writeFile(config.bridgeTokenFile, "fixture-only");
  const host = express();
  host.use(express.json());
  let starts = 0,
    resets = 0;
  host.use((req, res, next) => {
    if (req.path.startsWith("/codex"))
      expect(req.headers.authorization).toBe("Bearer fixture-only");
    next();
  });
  host.get("/codex/status", (_req, res) =>
    res.json({
      executionAvailable: true,
      authentication: { status: "authenticated" },
    }),
  );
  host.post("/codex/runs/reset", (_req, res) => {
    resets++;
    res.json({ stopped: true });
  });
  host.post("/reset", (_req, res) => res.json({ stopped: true }));
  host.post("/codex/runs", (req, res) => {
    starts++;
    expect(req.body.readOnly).toBe(true);
    expect(req.body.approveCloudExecution).toBe(true);
    res.json({
      state: "completed",
      code: 0,
      events: [
        {
          stream: "stdout",
          text:
            JSON.stringify({
              type: "turn.completed",
              usage: { input_tokens: 32, output_tokens: 7 },
            }) + "\n",
        },
      ],
    });
  });
  host.post("/codex/runs/:id/cancel", (_req, res) =>
    res.json({ state: "cancelled" }),
  );
  async function listen(app: express.Express) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.on("listening", r));
    cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
    return `http://127.0.0.1:${(server.address() as any).port}`;
  }
  config.bridgeUrl = await listen(host);
  config.workerUrl = config.bridgeUrl;
  const store = new Store(":memory:");
  cleanups.push(async () => store.close());
  const manager = new TaskManager(store);
  cleanups.push(() => manager.shutdown());
  configureTestTeam(store);
  const { app } = createApp(store, manager);
  const url = await listen(app);
  const post = async (p: string, body: unknown) =>
    fetch(url + "/api" + p, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const response = await post("/org/tasks", {
    projectId: "workspace",
    departmentId: "studio",
    agentInstanceId: "studio_engineer",
    title: "Cloud fixture",
    prompt: "Analyze a complex multi-file bug. Read only.",
    provider: "cloud",
  });
  expect(response.status).toBe(201);
  const task = await response.json();
  expect(task.state).toBe("awaiting_approval");
  manager.pump();
  await sleep(30);
  expect(starts).toBe(0);
  expect(
    (
      await post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(409);
  expect((await post("/codex/config", { enabled: true })).status).toBe(200);
  expect(starts).toBe(0);
  expect((await post(`/tasks/${task.id}/approve-execution`, {})).status).toBe(
    400,
  );
  expect(
    (
      await post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(200);
  await until(() =>
    ["completed", "failed", "blocked"].includes(store.task(task.id).state),
  );
  expect(
    store.task(task.id),
    JSON.stringify(store.events(0, task.id)),
  ).toMatchObject({ state: "completed" });
  expect(starts).toBe(1);
  expect(store.task(task.id).usage).toMatchObject({
    source: "codex",
    inputTokens: 32,
    outputTokens: 7,
  });
  expect(store.events(0, task.id).some((e) => e.kind === "codex.stdout")).toBe(
    true,
  );
  expect(
    (
      await post(`/tasks/${task.id}/approve-execution`, {
        approveCloudExecution: true,
      })
    ).status,
  ).toBe(409);
  await manager.recover();
  manager.pump();
  await sleep(30);
  expect(starts).toBe(1);
  expect(resets).toBe(0);
  const interrupted = store.create(
    {
      projectId: "workspace",
      title: "Interrupted fixture",
      prompt: "Read only",
      provider: "cloud",
      departmentId: "studio",
      agentInstanceId: "studio_engineer",
      agentId: "studio_engineer",
    },
    "Host Codex default",
    "connecting",
  );
  store.patch(interrupted.id, {
    assignment: store.task(task.id).assignment,
    approvalDecision: "approved_execution",
    approvedAt: new Date().toISOString(),
  });
  await manager.recover();
  manager.pump();
  await sleep(30);
  expect(store.task(interrupted.id).state).toBe("interrupted");
  expect(starts).toBe(1);
  expect(resets).toBe(1);
});
it("task metrics distinguish unknown usage from reported zero and show elapsed execution time", () => {
  const task = { startedAt: null, finishedAt: null } as Task;
  expect(taskTokens(task)).toBe("Not reported");
  expect(taskDuration(task)).toBe("Not started");
  task.usage = { source: "codex", observations: 1, inputTokens: 0 };
  expect(taskTokens(task)).toBe("0 in / — out");
  task.startedAt = "2026-11-16T12:00:00Z";
  task.finishedAt = "2026-11-16T12:01:03Z";
  expect(taskDuration(task)).toBe("1m 3s");
});

it("cancellation racing native startup prevents any process from launching", async () => {
  const d = await dir();
  let starts = 0;
  const executor = new CodexExecutor(d, (() => {
    starts++;
    throw Error("Must never spawn");
  }) as typeof spawn);
  await executor.init();
  const id = randomUUID();
  const starting = executor.start({
    id,
    projectId: "workspace",
    prompt: "Analyze",
    readOnly: true,
    approveCloudExecution: true,
  });
  const outcome = starting.catch((e) => e.message);
  await executor.cancel(id);
  await outcome;
  expect(starts).toBe(0);
  expect(executor.view(id).state).toBe("cancelled");
});
