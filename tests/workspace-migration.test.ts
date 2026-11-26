import { installAgencyLibrary } from "../apps/server/src/bundled-agency.js";
import { configureTestTeam } from "./fixtures/configured-team.js";
import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { Server } from "node:http";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  seedOrganization,
  organization,
  organizationSummary,
  registryDefinitions,
  agentInstance,
  createInstanceTask,
} from "../apps/server/src/organization.js";
import { migrateGeneralWorkspace } from "../apps/server/src/workspace-migration.js";
import { currentLibraryTemplates } from "../packages/shared/src/agency.js";
import { createApp } from "../apps/server/src/app.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { sanitizeItems } from "../apps/server/src/plans.js";
import { handoffPath } from "../apps/server/src/cloud.js";
let store: Store,
  dir: string,
  server: Server | undefined,
  close: (() => void) | undefined;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "zarduk-workspace-"));
  config.projects = [{ id: "workspace", name: "Workspace", path: dir }];
  config.legacyGodot = false;
  await writeFile(
    path.join(dir, "AGENTS.md"),
    "# Owner guidance\nFollow the generic workspace marker. Preserve existing code and documents.",
  );
  store = new Store(":memory:");
  seedOrganization(store);
});
afterEach(async () => {
  close?.();
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  server = undefined;
  close = undefined;
  store.close();
  await rm(dir, { recursive: true, force: true });
});
it("archives game defaults, creates a neutral team, preserves task history and is idempotent", async () => {
  const before = organization(store);
  const legacy = store.create(
    {
      projectId: "sandbox",
      title: "Historical game task",
      prompt: "Old scope",
      provider: "cloud",
    },
    "codex",
    "awaiting_approval",
  );
  migrateGeneralWorkspace(store);
  const next = organization(store);
  expect(next.departments.find((d) => d.id === "game")?.disabled).toBe(true);
  expect(next.departments.find((d) => d.id === "studio")).toMatchObject({
    name: "General Workspace",
    projectId: "workspace",
    disabled: false,
  });
  expect(
    next.instances.filter((a) => a.departmentId === "studio"),
  ).toHaveLength(3);
  expect(
    next.instances
      .filter((a) => a.departmentId === "game")
      .every((a) => !a.enabled),
  ).toBe(true);
  expect(store.task(legacy.id)).toEqual(legacy);
  expect(store.setting("workspace:before-general:v1", null)).toEqual(before);
  const visible = organizationSummary(store);
  expect(visible.skills.some((s) => /godot/i.test(s.name))).toBe(false);
  expect(
    currentLibraryTemplates(next.templates, next.instances).some(
      (t) => t.discipline === "Game Development",
    ),
  ).toBe(false);
  const registry = await registryDefinitions(store, undefined, undefined, true);
  expect(registry).toHaveLength(10);
  expect(registry.every((a) => a.departmentId !== "game")).toBe(true);
  expect(
    registry.find((a) => a.id === "studio_engineer")?.instructions,
  ).toContain("generic workspace marker");
  expect(registry.find((a) => a.id === "studio_engineer")?.readOnly).toBe(true);
  migrateGeneralWorkspace(store);
  expect(organization(store)).toEqual(next);
});
it("refuses to migrate while any current execution or queued task could be interrupted", () => {
  const before = organization(store);
  store.create(
    {
      projectId: "workspace",
      title: "Queued fixture",
      prompt: "Hold",
      provider: "local",
    },
    "fixture",
  );
  expect(() => migrateGeneralWorkspace(store)).toThrow("queue to be idle");
  expect(organization(store)).toEqual(before);
  expect(store.setting("workspace:general:v1", false)).toBe(false);
});
it("does not follow workspace guidance symlinks or accept engine tools through task and plan APIs", async () => {
  migrateGeneralWorkspace(store);
  const input = {
    projectId: "workspace",
    departmentId: "studio",
    agentInstanceId: "studio_engineer",
    title: "Engine tool fixture",
    prompt: "Read-only review",
    provider: "local" as const,
    checkpoint: false,
    risk: "low" as const,
    dependencies: [],
    priority: 50,
    validateAfter: false,
    executionTool: "godot" as const,
  };
  await expect(createInstanceTask(store, input)).rejects.toThrow(
    "not available",
  );
  expect(() =>
    sanitizeItems([
      {
        title: "Engine",
        prompt: "Review",
        agentId: "studio_reviewer",
        provider: "local",
        executionTool: "godot",
        risk: "low",
        dependencies: [],
        priority: 50,
        reason: "Fixture",
      },
    ]),
  ).toThrow("archived");
  await rm(path.join(dir, "AGENTS.md"));
  await symlink(
    path.join(os.tmpdir(), "unrelated-instructions"),
    path.join(dir, "AGENTS.md"),
  );
  await expect(registryDefinitions(store, "studio")).rejects.toThrow(
    "regular file",
  );
});
it("retired validation endpoints and archived workspace approvals cannot start execution", async () => {
  configureTestTeam(store);
  const app = createApp(store, new TaskManager(store));
  close = app.close;
  server = app.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server!.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const get = await fetch(base + "/validations");
  expect(get.status).toBe(410);
  const post = await fetch(base + "/validations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId: "workspace" }),
  });
  expect(post.status).toBe(410);
  const legacy = store.create(
    {
      projectId: "sandbox",
      title: "Old request",
      prompt: "Historical",
      provider: "cloud",
    },
    "codex",
    "awaiting_approval",
  );
  const approve = await fetch(base + `/tasks/${legacy.id}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ approveCloudHandoff: true }),
  });
  expect(approve.status).toBe(409);
  expect(store.task(legacy.id)).toEqual(legacy);
  const configured = agentInstance(store, "studio_engineer").instance;
  const result = await fetch(
    base + `/org/instances/${configured.id}/configure`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instance: { ...configured, executionTool: "godot" },
      }),
    },
  );
  expect(result.status).toBe(409);
  expect(agentInstance(store, configured.id).instance.executionTool).toBe(
    "opencode",
  );
});
it("maps Docker workspaces to host paths in Codex handoffs without requiring a game project", async () => {
  config.bridgeTokenFile = path.join(dir, "token");
  await writeFile(
    path.join(dir, "projects.json"),
    JSON.stringify([
      { id: "workspace", path: "/Users/owner/Zarduk/workspace" },
    ]),
  );
  expect(await handoffPath("workspace", "/workspaces/main")).toBe(
    "/Users/owner/Zarduk/workspace",
  );
});

it("installs the attributed catalog offline, retires untouched starters and keeps placements across restarts", () => {
  migrateGeneralWorkspace(store);
  installAgencyLibrary(store);
  const org = organization(store);
  expect(org.departments.filter((d) => !d.disabled).map((d) => d.id)).toEqual([
    "studio",
  ]);
  const members = org.instances.filter((a) => !a.removedAt && a.enabled);
  expect(members.map((a) => a.name)).toEqual(["Project Manager"]);
  const pm = agentInstance(store, members[0].id);
  expect(pm.template).toMatchObject({
    baseRole: "dev_manager",
    source: { path: "project-management/project-manager-senior.md" },
  });
  const visible = currentLibraryTemplates(org.templates, org.instances);
  expect(visible.length).toBeGreaterThan(250);
  const library = visible.filter(
    (t) => t.discipline !== "local" && t.discipline !== "tiny",
  );
  expect(
    library.every((t) => t.instructions.trim() && t.source?.license === "MIT"),
  ).toBe(true);
  // Compact local-edition profiles install alongside the library.
  const local = visible.filter((t) => t.discipline === "local");
  expect(local.map((t) => t.name)).toEqual(
    expect.arrayContaining(["Project Manager", "Developer", "QA Tester"]),
  );
  expect(local.every((t) => t.instructions.length < 6000)).toBe(true);
  const devops = visible.find((t) => t.name === "DevOps Automator")!;
  store.saveRecord("instance", {
    ...pm.instance,
    id: "placed_devops",
    name: devops.name,
    templateId: devops.id,
  });
  installAgencyLibrary(store);
  expect(agentInstance(store, "placed_devops").template.id).toBe(devops.id);
  expect(organization(store).templates).toHaveLength(org.templates.length);
});
