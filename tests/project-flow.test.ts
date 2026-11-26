import { configureTestTeam } from "./fixtures/configured-team.js";
import { afterEach, expect, it } from "vitest";
import {
  mkdtemp,
  realpath,
  mkdir,
  writeFile,
  rm,
  symlink,
  readFile,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import express from "express";
import { ProjectCatalog } from "../apps/server/src/project-catalog.js";
import { managerSelection } from "../apps/server/src/manager-policy.js";
import { managerProfiles } from "../apps/server/src/manager-profiles.js";
import { config } from "../apps/server/src/config.js";
import { Store } from "../apps/server/src/store.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { createApp } from "../apps/server/src/app.js";
import { snapshotFiles } from "../apps/server/src/files.js";
import { textSnapshot } from "../apps/server/src/diffs.js";
const clean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of clean.splice(0).reverse()) await f();
});
async function temp() {
  const p = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "zarduk-project-flow-")),
  );
  clean.push(() => rm(p, { recursive: true, force: true }));
  return p;
}
it("project browser registers original folders, survives restart, rejects traversal and external symlinks, serializes concurrent selection", async () => {
  const root = await temp(),
    outside = await temp(),
    file = path.join(outside, "catalog.json");
  await mkdir(path.join(root, "game"));
  await writeFile(path.join(root, "game", "project.godot"), "original");
  await symlink(outside, path.join(root, "escape"));
  const projects: any[] = [];
  const catalog = new ProjectCatalog(root, projects, file);
  expect((await catalog.browse()).folders.map((f) => f.name)).toEqual(["game"]);
  await expect(catalog.register("../elsewhere")).rejects.toThrow(/inside/);
  await expect(catalog.register(outside)).rejects.toThrow(/inside/);
  await expect(catalog.register("escape")).rejects.toThrow(/real directory/);
  const [a, b] = await Promise.all([
    catalog.register("game"),
    catalog.register("game"),
  ]);
  expect(a).toEqual(b);
  expect(projects).toHaveLength(1);
  expect(a.path).toBe(path.join(root, "game"));
  expect(await readFile(path.join(root, "game", "project.godot"), "utf8")).toBe(
    "original",
  );
  const restored: any[] = [];
  await new ProjectCatalog(root, restored, file).load();
  expect(restored).toEqual(projects);
  const differentRoot: any[] = [];
  await new ProjectCatalog(
    root,
    differentRoot,
    file,
    "different-host-root",
  ).load();
  expect(differentRoot).toEqual([]);
  await rm(path.join(root, "game"), { recursive: true });
  await expect(
    new ProjectCatalog(root, [], file).load(),
  ).resolves.toBeUndefined();
});
it("maps absolute host paths to the mounted library", async () => {
  const root = await temp();
  const file = path.join(await temp(), "catalog.json");
  await mkdir(path.join(root, "Volumes", "Drive", "project"), {
    recursive: true,
  });
  const catalog = new ProjectCatalog(root, [], file, "/");
  expect(await catalog.browse()).toMatchObject({
    hostRoot: "/",
    canSelect: false,
  });
  await expect(catalog.register("/")).rejects.toThrow(
    /below the filesystem root/,
  );
  expect(await catalog.browse("/Volumes/Drive")).toMatchObject({
    relativePath: "Volumes/Drive",
    canSelect: true,
    folders: [{ name: "project", relativePath: "Volumes/Drive/project" }],
  });
  const project = await catalog.register("/Volumes/Drive/project");
  expect(project.path).toBe(path.join(root, "Volumes", "Drive", "project"));
  expect(await catalog.register("Volumes/Drive/project")).toEqual(project);
  const limited = new ProjectCatalog(root, [], file, "/Users/dev");
  await expect(limited.browse("/Users/developer")).rejects.toThrow(/inside/);
});
it("free manager has no implicit local, paid, or alternative-free fallback", () => {
  const free = {
    id: "deepseek-v4.1-flash-free",
    providerID: "opencode",
    enabled: true,
    status: "active",
    cost: [{ input: 0, output: 0 }],
  };
  const local = { id: "qwen", providerID: "ollama", enabled: true };
  expect(
    managerSelection([free, local], free.id, "qwen", { until: 0 }, 100).id,
  ).toBe(free.id);
  expect(() =>
    managerSelection([free, local], free.id, "qwen", { until: 1000 }, 100),
  ).toThrow(/No local or paid fallback/);
  expect(() =>
    managerSelection([free, local], "retired-free", "qwen", { until: 0 }, 100),
  ).toThrow(/unavailable/);
  expect(() =>
    managerSelection(
      [{ ...free, cost: [{ input: 1, output: 2 }] }],
      free.id,
      "qwen",
      { until: 0 },
      100,
    ),
  ).toThrow(/unavailable/);
  expect(managerSelection([local], "local", "qwen", { until: 1000 }, 100)).toBe(
    local,
  );
});
it("manager receives a bounded profile summary per agent, never the whole profile", () => {
  const md =
    "# Designer\n\nDesigns calm, accessible interfaces for data-heavy products.\n\n## Core Mission\n" +
    "x".repeat(22000) +
    "\n\n## Example Deliverable\n```ts\nconst a = 1;\n```\n## Accessibility Reviews\nSPECIALTY_AT_END";
  const profiles = managerProfiles([
    {
      id: "designer",
      name: "Developer",
      description: "Generalist",
      readOnly: true,
      profileMarkdown: md,
      instructions: "old truncated context",
    } as any,
  ]);
  const card = JSON.parse(profiles);
  expect(card).toMatchObject({ id: "designer", access: "read-only" });
  expect(card.profileSummary).toContain("Designs calm, accessible interfaces");
  // Headings describe focus; example/deliverable sections are noise.
  expect(card.profileSummary).toContain("Core Mission; Accessibility Reviews");
  expect(card.profileSummary).not.toContain("Example");
  expect(profiles.length).toBeLessThan(1000);
  // Even a huge room stays small instead of failing.
  expect(
    managerProfiles(
      Array.from(
        { length: 12 },
        (_, i) => ({ id: `a${i}`, profileMarkdown: md }) as any,
      ),
    ).length,
  ).toBeLessThan(12000);
});
it("room-scoped delegation reads agent.md and selected workspace; project selection grants team tools without mutating historical snapshots", async () => {
  const original = { ...config };
  clean.push(async () => Object.assign(config, original));
  const root = await temp();
  await mkdir(path.join(root, "game"));
  await writeFile(
    path.join(root, "game", "AGENTS.md"),
    "Selected game guidance",
  );
  Object.assign(config, {
    executionBackend: "opencode-v2",
    projects: [
      { id: "workspace", name: "Workspace", path: root },
      { id: "game", name: "Game", path: path.join(root, "game") },
    ],
    bridgeTokenFile: path.join(root, "token"),
  });
  await writeFile(config.bridgeTokenFile, "fixture-only");
  async function listen(app: express.Express) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.on("listening", r));
    clean.push(() => new Promise<void>((r) => server.close(() => r())));
    return `http://127.0.0.1:${(server.address() as any).port}`;
  }
  const worker = express();
  worker.use(express.json({ limit: "512kb" }));
  let managerCalls = 0;
  worker.post("/reset", (_q, r) => r.json({ stopped: true }));
  worker.post("/manager", (q, r) => {
    managerCalls++;
    expect(q.headers.authorization).toBe("Bearer fixture-only");
    const messages = q.body.messages;
    // The manager gets a bounded summary; the executor gets the full profile.
    expect(messages[0].content).toContain("Vector artwork specialist.");
    expect(messages[0].content).not.toContain("FULL_VECTOR_PROFILE_TAIL");
    expect(messages[0].content).not.toContain('"id":"infra_network"');
    expect(messages[0].content).toContain('"workspace":"game"');
    r.json({
      text: JSON.stringify({
        provider: "CLOUD",
        agentId: "studio_engineer",
        reason: "Its saved instructions specialize in vector graphics.",
      }),
      model: "opencode/deepseek-v4.1-flash-free",
      inference: "cloud",
    });
  });
  config.workerUrl = await listen(worker);
  const store = new Store(":memory:");
  clean.push(async () => store.close());
  const manager = new TaskManager(store);
  clean.push(() => manager.shutdown());
  configureTestTeam(store);
  const app = createApp(store, manager);
  const base = await listen(app.app);
  clean.push(async () => app.close());
  const post = (p: string, data: any) =>
    fetch(base + "/api" + p, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const template = store
    .records<any>("template")
    .find((t) => t.id === "template_studio_engineer");
  store.saveRecord("template", {
    ...template,
    specialty: "Generalist",
    instructions:
      "Vector artwork specialist. " +
      "x".repeat(19000) +
      "FULL_VECTOR_PROFILE_TAIL",
  });
  const historical = await post("/org/tasks", {
    projectId: "workspace",
    departmentId: "studio",
    agentInstanceId: "studio_engineer",
    title: "Frozen prior task",
    prompt: "Review only",
    provider: "cloud",
  });
  expect(historical.status).toBe(201);
  const oldTask = await historical.json();
  const changed = await post("/org/departments/studio", {
    projectId: "game",
    executionAccess: "project",
  });
  expect(changed.status).toBe(200);
  const instances = store
    .records<any>("instance")
    .filter((a) => a.departmentId === "studio" && !a.removedAt);
  expect(
    instances.every(
      (a) =>
        a.permissions.projectIds.includes("game") &&
        a.permissions.tools === "project" &&
        a.permissions.workspace === "edit",
    ),
  ).toBe(true);
  expect(store.task(oldTask.id)).toEqual(oldTask);
  const response = await post("/org/route", {
    departmentId: "studio",
    projectId: "game",
    prompt: "Create vector art for this game",
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({
    agentInstanceId: "studio_engineer",
    targetProjectId: "game",
    provider: "cloud",
    model: "opencode/deepseek-v4.1-flash-free",
  });
  expect(result.reviewedAgents.map((a: any) => a.id)).not.toContain(
    "infra_network",
  );
  expect(managerCalls).toBe(1);
  const jobResponse = await post("/org/tasks", {
    projectId: "game",
    departmentId: "studio",
    agentInstanceId: "studio_engineer",
    title: "Vector task",
    prompt: "Create an SVG",
    provider: "cloud",
  });
  expect(jobResponse.status).toBe(201);
  const job = await jobResponse.json();
  expect(job).toMatchObject({
    state: "awaiting_approval",
    projectId: "game",
    assignment: { readOnly: false, permissions: { tools: "project" } },
  });
  expect(job.assignment.instructions).toContain("FULL_VECTOR_PROFILE_TAIL");
});
it("project-mode file review records symlinks without reading their external target", async () => {
  const root = await temp(),
    outside = await temp();
  await writeFile(path.join(outside, "private.txt"), "external content");
  await symlink(path.join(outside, "private.txt"), path.join(root, "link.txt"));
  const project = { id: "test", name: "test", path: root };
  const files = await snapshotFiles(project, { allowSymlinks: true });
  expect(files.get("link.txt")).toMatch(/^symlink:/);
  expect((await textSnapshot(project, files)).has("link.txt")).toBe(false);
});
