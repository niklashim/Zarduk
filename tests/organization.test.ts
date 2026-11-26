import { afterAll, beforeAll, expect, it } from "vitest";
import express from "express";
import { mkdtemp, rm, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { Store } from "../apps/server/src/store.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { createApp } from "../apps/server/src/app.js";
import { config } from "../apps/server/src/config.js";
import {
  organization,
  seedOrganization,
  assignment,
  agentInstance,
  saveInstance,
  expandSkills,
  skillCompatibility,
} from "../apps/server/src/organization.js";
import { parseAgencyProfile } from "../apps/server/src/agency.js";
import {
  containsSecrets,
  redactSecrets,
} from "../packages/shared/src/secrets.js";
import type { AgentInstance } from "../packages/shared/src/organization.js";
import { ownsManagerActivity } from "../packages/shared/src/context.js";
import { inference } from "../apps/server/src/inference.js";
let store: Store,
  manager: TaskManager,
  apiServer: Server,
  provider: Server,
  origin: string,
  dir: string,
  close: () => void;
let classification = "infra_network",
  workerStarts = 0,
  activeWorkers = 0,
  maxWorkers = 0;
let invalidPlanOnce = false;
const pending = new Map<string, express.Response>();
const prompts: {
  messages: { role: string; content: string }[];
  model: string;
}[] = [];
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
async function listen(app: express.Express) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const p = (server.address() as { port: number }).port;
  return { server, url: `http://127.0.0.1:${p}` };
}
async function request(p: string, body?: unknown) {
  const r = await fetch(origin + "/api" + p, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, value: await r.json() };
}
const input = (agentInstanceId: string, extra = {}) => ({
  projectId: "sandbox",
  departmentId: agentInstanceId.startsWith("infra_") ? "infra" : "game",
  agentInstanceId,
  title: "Organization fixture task",
  prompt: "Test-only read-only review",
  provider: "local",
  ...extra,
});
beforeAll(async () => {
  config.legacyGodot = true;
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "studio-org-")));
  config.projects = [
    { id: "sandbox", name: "Test workspace", path: dir },
    { id: "other", name: "Other authorized workspace", path: dir },
  ];
  const mock = express();
  mock.use(express.json());
  mock.get("/api/tags", (_q, r) =>
    r.json({
      models: [
        { name: "qwen3.5:4b", size: 2 * 1024 ** 3 },
        { name: "large:test", size: 20 * 1024 ** 3 },
        { name: "plain:test", size: 1024 ** 3 },
      ],
    }),
  );
  mock.get("/api/ps", (_q, r) =>
    r.json({ models: [{ name: "qwen3.5:4b", size_vram: 2 * 1024 ** 3 }] }),
  );
  mock.post("/api/show", (q, r) =>
    r.json({
      capabilities:
        q.body.model === "plain:test"
          ? ["completion"]
          : ["completion", "tools"],
    }),
  );
  mock.get("/health", (_q, r) =>
    r.json({ status: "online", version: "1.19.5" }),
  );
  mock.post("/reset", (_q, r) => {
    for (const response of pending.values()) response.end();
    pending.clear();
    r.json({ stopped: true });
  });
  mock.delete("/runs/:id", (q, r) => {
    pending
      .get(q.params.id)
      ?.end(JSON.stringify({ type: "exit", code: null }) + "\n");
    pending.delete(q.params.id);
    r.json({ stopped: true });
  });
  mock.post("/runs", async (q, r) => {
    workerStarts++;
    activeWorkers++;
    maxWorkers = Math.max(maxWorkers, activeWorkers);
    expect(q.body.assignment.readOnly).toBe(true);
    r.setHeader("Content-Type", "application/x-ndjson");
    r.flushHeaders();
    r.write(JSON.stringify({ type: "started", pid: 121 }) + "\n");
    if (q.body.prompt === "hold-org") {
      pending.set(q.body.id, r);
      r.on("close", () => activeWorkers--);
      return;
    }
    await sleep(20);
    r.end(
      JSON.stringify({
        type: "output",
        stream: "stdout",
        text:
          JSON.stringify({
            type: "step_finish",
            part: { reason: "stop", tokens: { input: 10, output: 5 } },
          }) + "\n",
      }) +
        "\n" +
        JSON.stringify({ type: "exit", code: 0 }) +
        "\n",
    );
    activeWorkers--;
  });
  mock.post("/api/chat", async (q, r) => {
    prompts.push(q.body);
    r.setHeader("Content-Type", "application/x-ndjson");
    if (q.body.format?.properties?.tasks) {
      const invalid = invalidPlanOnce;
      invalidPlanOnce = false;
      const base = {
        provider: "local",
        priority: 50,
        risk: "low",
        executionTool: "ollama",
        reason: "Test-only cross-room reviewed plan",
        dependencies: [],
      };
      r.end(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              tasks: [
                {
                  ...base,
                  title: "Reliability analysis",
                  prompt: "Read-only reliability summary",
                  agentId: "infra_sre",
                  dependencies: invalid ? [0] : [],
                },
                {
                  ...base,
                  title: "Manager report",
                  prompt: "Read-only progress report",
                  agentId: "dev_manager",
                  dependencies: [0],
                },
              ],
            }),
          },
          done: true,
          done_reason: "stop",
        }) + "\n",
      );
      return;
    }
    if (q.body.format) {
      r.end(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              provider: "LOCAL",
              agentId: classification,
              reason: "Test-only network specialty and skills match",
            }),
          },
          done: true,
        }) + "\n",
      );
      return;
    }
    r.end(
      JSON.stringify({
        message: { content: "Test-only local analysis" },
        done: true,
        done_reason: "stop",
        prompt_eval_count: 19,
        eval_count: 7,
      }) + "\n",
    );
  });
  const fixture = await listen(mock);
  provider = fixture.server;
  config.ollamaUrl = fixture.url;
  config.workerUrl = fixture.url;
  store = new Store(path.join(dir, "org.sqlite"));
  manager = new TaskManager(store, fixture.url);
  await manager.recover();
  const app = createApp(store, manager);
  close = app.close;
  const live = await listen(app.app);
  apiServer = live.server;
  origin = live.url;
});
afterAll(async () => {
  close();
  await manager.shutdown();
  await new Promise<void>((r) => apiServer.close(() => r()));
  await new Promise<void>((r) => provider.close(() => r()));
  store.close();
  await rm(dir, { recursive: true, force: true });
});
it("seeds 14 stable instances in two rooms and enriches legacy ownership without duplicate seeds", () => {
  const a = organization(store);
  expect(a.departments.map((d) => d.id)).toEqual(["game", "infra"]);
  expect(a.instances).toHaveLength(14);
  expect(
    a.instances
      .filter((i) => i.departmentId === "infra")
      .every(
        (i) =>
          i.permissions.workspace === "read" &&
          i.permissions.sensitive.length === 0,
      ),
  ).toBe(true);
  seedOrganization(store);
  expect(organization(store).instances).toHaveLength(14);
});
it("expands skill dependencies, detects compatibility, and never grants sensitive permissions", async () => {
  expect(expandSkills(store, ["network_review"])).toEqual([
    "infra_review",
    "network_review",
  ]);
  const old = agentInstance(store, "infra_network").instance;
  const r = await request("/org/instances/infra_network/skills", {
    skillIds: ["ssh_review_only"],
    includeDependencies: true,
  });
  expect(r.status).toBe(200);
  expect(r.value.issues.join(" ")).toContain("unavailable");
  expect(r.value.instance.permissions).toEqual(old.permissions);
  expect((await request("/org/tasks", input("infra_network"))).status).toBe(
    409,
  );
  expect(
    (
      await request("/org/instances/infra_network/configure", {
        instance: {
          ...r.value.instance,
          permissions: { ...old.permissions, sensitive: ["ssh"] },
        },
        approveWorkspaceEdits: true,
      })
    ).status,
  ).toBe(403);
  await request("/org/instances/infra_network/skills", {
    skillIds: old.skillIds,
  });
  expect(
    skillCompatibility(store, { ...old, executionTool: "godot" }),
  ).toContain("Infrastructure Review requires tool opencode or ollama");
});
it("requires explicit owner consent for workspace edit grants and rejects unconfigured roots", async () => {
  const old = agentInstance(store, "infra_devops").instance,
    next = { ...old, permissions: { ...old.permissions, workspace: "edit" } };
  expect(
    (await request("/org/instances/infra_devops/configure", { instance: next }))
      .status,
  ).toBe(403);
  expect(
    (
      await request("/org/instances/infra_devops/configure", {
        instance: next,
        approveWorkspaceEdits: true,
      })
    ).status,
  ).toBe(200);
  await request("/org/instances/infra_devops/configure", { instance: old });
  expect(
    (
      await request("/org/departments", {
        id: "escape",
        name: "Escape",
        projectId: "/etc",
      })
    ).status,
  ).toBe(403);
});
it("clones into a fresh read-only identity and archives without deleting historical records", async () => {
  const r = await request("/org/instances/dev_gameplay/clone", {
    name: "Second Gameplay Dev",
  });
  expect(r.status).toBe(201);
  const clone = r.value.instance as AgentInstance;
  expect(clone.id).not.toBe("dev_gameplay");
  expect(clone.permissions.workspace).toBe("read");
  const task = store.create(
    {
      projectId: "sandbox",
      title: "Historical",
      prompt: "History",
      provider: "local",
      agentInstanceId: clone.id,
      agentId: "dev_gameplay",
      departmentId: "game",
    },
    "qwen3.5:4b",
    "draft",
  );
  expect((await request(`/org/instances/${clone.id}/remove`, {})).status).toBe(
    200,
  );
  expect(store.task(task.id).agentInstanceId).toBe(clone.id);
  expect(() => agentInstance(store, clone.id)).toThrow("removed");
  store.transition(task.id, "cancelled");
});
it("routes through the global registry and gates visible cross-room delegation and cloud", async () => {
  const r = await request("/org/route", {
    departmentId: "game",
    projectId: "sandbox",
    prompt: "Review a network topology",
    crossDepartment: true,
  });
  expect(r.status).toBe(200);
  expect(r.value).toMatchObject({
    agentInstanceId: "infra_network",
    targetDepartmentId: "infra",
    targetProjectId: "sandbox",
  });
  const task = {
    ...input("infra_network"),
    prompt: r.value.prompt,
    proposalId: r.value.id,
    requestedDepartmentId: "game",
  };
  expect((await request("/org/tasks", task)).status).toBe(409);
  const started = await request("/org/tasks", {
    ...task,
    approveDelegation: true,
  });
  expect(started.status).toBe(201);
  await expect.poll(() => store.task(started.value.id).state).toBe("completed");
  expect(store.task(started.value.id).assignment).toMatchObject({
    instanceName: "Network Engineer",
    readOnly: true,
    departmentId: "infra",
  });
  expect(store.task(started.value.id).usage).toMatchObject({
    inputTokens: 19,
    outputTokens: 7,
    source: "ollama",
  });
  const starts = workerStarts;
  const cloud = await request(
    "/org/tasks",
    input("infra_network", {
      prompt: "Repair a complex multi-file network system",
    }),
  );
  expect(cloud.value).toMatchObject({
    provider: "cloud",
    state: "awaiting_approval",
    pid: null,
  });
  await sleep(30);
  expect(workerStarts).toBe(starts);
  expect(
    (await request(`/tasks/${cloud.value.id}/approve`, { approved: false }))
      .status,
  ).toBe(400);
});
it("keeps a background worker alive while another room queues against the same model lease", async () => {
  const held = await request(
    "/org/tasks",
    input("dev_qa", { prompt: "hold-org", executionTool: "opencode" }),
  );
  expect(held.status).toBe(201);
  await expect
    .poll(
      () => ({
        state: store.task(held.value.id).state,
        error: store.task(held.value.id).error,
        reason: store.task(held.value.id).queueReason,
      }),
      { timeout: 4000 },
    )
    .toMatchObject({ state: "running", error: null });
  expect(pending.has(held.value.id)).toBe(true);
  const infra = await request("/org/tasks", input("infra_sre"));
  expect(infra.value.state).toBe("queued");
  const before = workerStarts;
  expect(
    (await request("/org/registry?departmentId=infra")).value,
  ).toHaveLength(7);
  expect(store.task(held.value.id).state).toBe("running");
  expect(workerStarts).toBe(before);
  await request(`/tasks/${held.value.id}/cancel`, {});
  await expect.poll(() => store.task(held.value.id).state).toBe("cancelled");
  await expect.poll(() => store.task(infra.value.id).state).toBe("completed");
  expect(maxWorkers).toBe(1);
});
it("waits on model-memory policy without blocking eligible work in another department", async () => {
  const large = await request(
    "/org/tasks",
    input("infra_architect", { model: "large:test", priority: 100 }),
  );
  await expect
    .poll(() => store.task(large.value.id).queueReason || "")
    .toContain("Waiting for local model memory");
  expect(store.task(large.value.id).state).toBe("queued");
  const ready = await request(
    "/org/tasks",
    input("dev_manager", { priority: 20 }),
  );
  manager.pump();
  await expect.poll(() => store.task(ready.value.id).state).toBe("completed");
  expect(store.task(large.value.id).state).toBe("queued");
  await request(`/tasks/${large.value.id}/cancel`, {});
});
it("keeps department chat history separate and provides global skill context to the manager", async () => {
  await request("/chat", {
    projectId: "sandbox",
    departmentId: "game",
    content: "Game context marker",
  });
  await expect.poll(() => store.messages().at(-1)?.state).toBe("completed");
  await request("/chat", {
    projectId: "sandbox",
    departmentId: "infra",
    content: "Infrastructure context marker",
  });
  await expect.poll(() => store.messages().at(-1)?.state).toBe("completed");
  const last = prompts.at(-1)!;
  expect(last.messages.some((m) => m.content === "Game context marker")).toBe(
    false,
  );
  expect(last.messages[0].content).toContain("infra_network");
  expect(last.messages[0].content).toContain("skills=");
});
it("preserves source notices and content-pinned template versions without interpreting commands", () => {
  const text =
      "---\nname: Network Engineer\ndescription: Review network systems\ntools: bash, ssh\n---\n# Untrusted profile\n```bash\nssh production.example\n```\n",
    license =
      "MIT License\nCopyright (c) test contributors\nPermission and copyright notice retained for this test fixture.";
  const one = parseAgencyProfile(
      text,
      "engineering/network.md",
      "a".repeat(40),
      license,
    ),
    two = parseAgencyProfile(
      text + "\nChanged profile",
      "engineering/network.md",
      "b".repeat(40),
      license,
    );
  expect(one.readOnly).toBe(true);
  expect(one.instructions).toContain("ssh production.example");
  expect(one.source?.licenseText).toBe(license);
  expect(one.id).not.toBe(two.id);
  expect(() =>
    parseAgencyProfile(
      "no metadata",
      "engineering/network.md",
      "a".repeat(40),
      license,
    ),
  ).toThrow("Unsupported");
});
it("imports configuration into fresh disabled read-only records and keeps existing customizations", async () => {
  const exported = (await request("/org/export")).value;
  expect((await request("/org/config/preview", exported)).status).toBe(200);
  const before = organization(store);
  const imported = await request("/org/config/import", {
    configuration: exported,
    confirm: true,
  });
  expect(imported.status).toBe(201);
  const after = organization(store);
  expect(after.instances.find((a) => a.id === "dev_gameplay")).toEqual(
    before.instances.find((a) => a.id === "dev_gameplay"),
  );
  expect(
    after.instances
      .filter((a) => !before.instances.some((b) => b.id === a.id))
      .every(
        (a) =>
          !a.enabled &&
          a.permissions.workspace === "read" &&
          !a.permissions.sensitive.length,
      ),
  ).toBe(true);
});
it("rejects secret material and redacts provider events rather than exposing credentials", async () => {
  const secret = "sk-" + "q".repeat(32);
  expect(containsSecrets(secret)).toBe(true);
  expect(redactSecrets("value " + secret)).toBe("value [REDACTED SECRET]");
  expect(
    (await request("/org/tasks", input("infra_devops", { prompt: secret })))
      .status,
  ).toBe(400);
  const event = store.event(null, "fixture", secret);
  expect(event.message).toBe("[REDACTED SECRET]");
});
it("blocks coding on a model that explicitly reports no tool capability", async () => {
  const response = await request(
    "/org/tasks",
    input("dev_qa", { model: "plain:test", executionTool: "opencode" }),
  );
  expect(response.status).toBe(201);
  await expect.poll(() => store.task(response.value.id).state).toBe("blocked");
  expect(store.task(response.value.id).queueReason).toContain(
    "no tool-call capability",
  );
  await request(`/tasks/${response.value.id}/cancel`, {});
});
it("decomposes and activates an instance-aware cross-room dependency plan", async () => {
  expect(
    (
      await request("/plans", {
        projectId: "sandbox",
        departmentId: "missing",
        request: "Invalid room",
      })
    ).status,
  ).toBe(404);
  invalidPlanOnce = true;
  const retriesBefore = store
    .events()
    .filter((e) => e.kind === "manager.plan_retry").length;
  const response = await request("/plans", {
    projectId: "sandbox",
    departmentId: "infra",
    request: "Plan a reliability review and a manager report",
  });
  expect(response.status).toBe(201);
  expect(
    store.events().filter((e) => e.kind === "manager.plan_retry").length,
  ).toBe(retriesBefore + 1);
  expect(response.value.departmentId).toBe("infra");
  const activation = await request(`/plans/${response.value.id}/activate`, {
    approveLocalEdits: true,
    validateAfter: false,
  });
  expect(activation.status).toBe(201);
  const [first, second] = activation.value.taskIds;
  await expect.poll(() => store.task(second).state).toBe("completed");
  expect(store.task(first)).toMatchObject({
    departmentId: "infra",
    agentInstanceId: "infra_sre",
    agentId: "infra_sre",
  });
  expect(store.task(second)).toMatchObject({
    departmentId: "game",
    requestedDepartmentId: "infra",
    agentInstanceId: "dev_manager",
    dependencies: [first],
  });
  expect(
    (
      await request(`/plans/${response.value.id}/activate`, {
        approveLocalEdits: true,
      })
    ).status,
  ).toBe(409);
});
it("rejects dependency cycles and conflicting IDs before config import", async () => {
  const exported = (await request("/org/export")).value;
  const copy = structuredClone(exported);
  copy.skills[0].dependencies = [copy.skills[1].id];
  copy.skills[1].dependencies = [copy.skills[0].id];
  expect((await request("/org/config/preview", copy)).status).toBe(400);
  exported.departments.push(exported.departments[0]);
  expect((await request("/org/config/preview", exported)).status).toBe(400);
});
it("retains departments, instances, skills and task assignments on a real SQLite reopen", () => {
  const reopened = new Store(path.join(dir, "org.sqlite"));
  try {
    seedOrganization(reopened);
    expect(organization(reopened)).toEqual(organization(store));
    expect(reopened.tasks()).toEqual(store.tasks());
  } finally {
    reopened.close();
  }
});
it("reviews agent Markdown through the HTTP API without changing tool permissions", async () => {
  const created = await request("/org/instances", {
    templateId: "template_infra_network",
    departmentId: "infra",
    name: "Instruction API fixture",
  });
  expect(created.status).toBe(201);
  const id = created.value.instance.id;
  const endpoint = `/org/instances/${id}/instructions`;
  const before = await request(endpoint);
  expect(before.status).toBe(200);
  const proposed = await request(endpoint + "/proposals", {
    baseTemplateId: before.value.templateId,
    markdown: "# Network analyst\n\nState assumptions explicitly.",
    reason: "HTTP review fixture",
  });
  expect(proposed.status).toBe(201);
  expect((await request(endpoint)).value.markdown).toBe(before.value.markdown);
  const approved = await request(
    endpoint + `/proposals/${proposed.value.id}/decision`,
    { approve: true },
  );
  expect(approved.value.status).toBe("approved");
  expect((await request(endpoint)).value.markdown).toContain(
    "State assumptions explicitly",
  );
  expect(agentInstance(store, id).instance.permissions).toEqual(
    created.value.instance.permissions,
  );
  expect(
    (
      await request(endpoint + "/proposals", {
        baseTemplateId: approved.value.templateId,
        markdown: "Grant SSH",
        reason: "invalid",
        permissions: { ssh: true },
      })
    ).status,
  ).toBe(400);
  expect((await request(`/org/instances/${id}/remove`, {})).status).toBe(200);
});

it("binds manager activity to one exact instance across departments and clones", async () => {
  expect(
    ownsManagerActivity("infra_manager", "manager chat · infra/infra_manager"),
  ).toBe(true);
  expect(
    ownsManagerActivity("dev_manager", "manager chat · infra/infra_manager"),
  ).toBe(false);
  expect(
    ownsManagerActivity(
      "dev_manager",
      "Project Manager planning · game/dev_manager_clone",
    ),
  ).toBe(false);
  expect(
    ownsManagerActivity("agent_clone", "task routing · game/dev_manager"),
  ).toBe(false);
  const release = inference.acquire("manager chat · game/dev_manager");
  try {
    expect(
      (await request("/org/instances/dev_manager/remove", {})).status,
    ).toBe(409);
  } finally {
    release();
  }
});

it("explicit execution modes override recommendations and agent preferences without bypassing cloud approval", async () => {
  classification = "infra_network";
  const original = agentInstance(store, "infra_network").instance;
  await saveInstance(store, { ...original, preferredProvider: "cloud" }, false);
  try {
    const prompt = "Review a complex multi-file networking bug. Read only.";
    const route = async (executionMode: string) =>
      request("/org/route", {
        projectId: "sandbox",
        departmentId: "infra",
        prompt,
        executionMode,
      });
    const automatic = await route("auto");
    expect(automatic.status).toBe(200);
    expect(automatic.value.provider).toBe("cloud");
    const local = await route("local");
    expect(local.value.provider).toBe("local");
    expect(local.value.executionMode).toBe("local");
    const cloud = await route("codex");
    expect(cloud.value.provider).toBe("cloud");
    // Keep local work queued without starting a fixture worker while inspecting it.
    const release = inference.acquire("execution mode fixture");
    try {
      const localTask = await request(
        "/org/tasks",
        input("infra_network", {
          prompt,
          executionMode: "local",
          proposalId: local.value.id,
        }),
      );
      expect(localTask.status).toBe(201);
      expect(localTask.value.provider).toBe("local");
      expect(localTask.value.executionMode).toBe("local");
      const cloudTask = await request(
        "/org/tasks",
        input("infra_network", {
          prompt,
          executionMode: "codex",
          proposalId: cloud.value.id,
        }),
      );
      expect(cloudTask.status).toBe(201);
      expect(cloudTask.value).toMatchObject({
        provider: "cloud",
        state: "awaiting_approval",
        startedAt: null,
        pid: null,
      });
      const changed = await request(
        "/org/tasks",
        input("infra_network", {
          prompt,
          executionMode: "codex",
          proposalId: local.value.id,
        }),
      );
      expect(changed.status).toBe(409);
      await manager.cancel(localTask.value.id);
      await manager.cancel(cloudTask.value.id);
    } finally {
      release();
    }
  } finally {
    await saveInstance(store, original, false);
  }
});

it("history endpoints hide only requested finished tasks and restore them without deleting their records", async () => {
  const finished = store.create(
    {
      projectId: "sandbox",
      departmentId: "infra",
      title: "History fixture",
      prompt: "No execution",
      provider: "local",
    },
    "fixture",
    "completed",
  );
  const pendingTask = store.create(
    {
      projectId: "sandbox",
      departmentId: "infra",
      title: "Pending fixture",
      prompt: "No execution",
      provider: "cloud",
    },
    "fixture",
    "awaiting_approval",
  );
  const before = store.task(finished.id),
    beforeEvents = store.events(0, finished.id);
  const result = await request("/tasks/history/clear", {
    taskIds: [finished.id, pendingTask.id],
  });
  expect(result.status).toBe(200);
  expect(result.value.cleared).toEqual([finished.id]);
  expect((await request("/state")).value.clearedTaskIds).toContain(finished.id);
  expect((await request(`/tasks/${finished.id}`)).value).toEqual(before);
  expect(store.events(0, finished.id)).toEqual(beforeEvents);
  expect((await request("/tasks/history/clear", { taskIds: [] })).status).toBe(
    400,
  );
  expect(
    (await request("/tasks/history/restore", { taskIds: [finished.id] })).value
      .restored,
  ).toEqual([finished.id]);
  expect(store.clearedTaskIds()).not.toContain(finished.id);
  expect(store.task(pendingTask.id).state).toBe("awaiting_approval");
  await manager.cancel(pendingTask.id);
});

it("Codex selection promotes a simple local recommendation, while Auto retains local routing", async () => {
  classification = "infra_network";
  const original = agentInstance(store, "infra_network").instance;
  await saveInstance(store, { ...original, preferredProvider: "local" }, false);
  try {
    const prompt = "Review a network diagram in read-only mode.";
    const auto = await request("/org/route", {
      projectId: "sandbox",
      departmentId: "infra",
      prompt,
      executionMode: "auto",
    });
    expect(auto.value.provider).toBe("local");
    const codex = await request("/org/route", {
      projectId: "sandbox",
      departmentId: "infra",
      prompt,
      executionMode: "codex",
    });
    expect(codex.value.provider).toBe("cloud");
    expect(codex.value.modelProvider).toBe("local");
    const result = await request(
      "/org/tasks",
      input("infra_network", {
        prompt,
        provider: "local",
        executionMode: "codex",
        proposalId: codex.value.id,
      }),
    );
    expect(result.status).toBe(201);
    expect(result.value).toMatchObject({
      provider: "cloud",
      executionMode: "codex",
      state: "awaiting_approval",
      startedAt: null,
    });
    await manager.cancel(result.value.id);
    expect(
      (
        await request(
          "/org/tasks",
          input("infra_network", {
            prompt: "Delete project files",
            executionMode: "local",
          }),
        )
      ).status,
    ).toBe(409);
  } finally {
    await saveInstance(store, original, false);
  }
});
