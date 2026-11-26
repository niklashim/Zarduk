import { afterEach, beforeEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  assignment,
  organization,
  registryDefinitions,
  saveInstance,
  seedOrganization,
} from "../apps/server/src/organization.js";
import { installAgencyLibrary } from "../apps/server/src/bundled-agency.js";
import { createStudio } from "../apps/server/src/studios.js";
import { discoverAgents } from "../apps/server/src/agents.js";
import {
  executionRules,
  specialistSessionPrompt,
} from "../apps/server/src/opencode-session.js";
import {
  canEditFiles,
  mayChangeWorkspace,
  permissionMode,
  permissionsForMode,
} from "../packages/shared/src/permissions.js";
import {
  defaultRoomPermissions,
  localAgentTemplateId,
} from "../packages/shared/src/local-agents.js";
import {
  agentKind,
  devRoles,
  isCoordinator,
} from "../packages/shared/src/devs.js";
import {
  agentRoleLabel,
  disciplineAccent,
} from "../packages/shared/src/agency.js";

let store: Store;
let dir: string;
const legacy = config.legacyGodot;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "zarduk-access-"));
  config.projects = [{ id: "workspace", name: "Workspace", path: dir }];
  config.legacyGodot = false;
  store = new Store(":memory:");
  seedOrganization(store, false);
  installAgencyLibrary(store);
});
afterEach(async () => {
  store.close();
  config.legacyGodot = legacy;
  await rm(dir, { recursive: true, force: true });
});
const studio = (executionAccess: "restricted" | "project" = "project") =>
  createStudio(store, {
    requestId: randomUUID(),
    name: "Team " + randomUUID().slice(0, 6),
    projectId: "workspace",
    team: "general",
    extraAgents: ["code_reviewer", "security_reviewer"],
    executionAccess,
    approveWorkspaceEdits: executionAccess === "project",
  });

it("maps the three access levels to stored permissions and back", () => {
  for (const mode of ["read", "commands", "edit", "edit-restricted"] as const)
    expect(permissionMode(permissionsForMode(mode))).toBe(mode);
  const commands = permissionsForMode("commands");
  expect(commands).toEqual({ workspace: "read", tools: "project" });
  expect(canEditFiles(commands)).toBe(false);
  // Shell can change files: commands runs count as writable.
  expect(mayChangeWorkspace(commands)).toBe(true);
  expect(mayChangeWorkspace(permissionsForMode("read"))).toBe(false);
});

it("read + run commands allows shell but no edit tools", () => {
  const rules = executionRules(false, "project", [".env*"], [], false);
  expect(rules).toContainEqual({
    action: "shell",
    resource: "*",
    effect: "allow",
  });
  expect(rules.some((r) => r.action === "edit" && r.effect === "allow")).toBe(
    false,
  );
  // Editing agents keep their edit tools.
  expect(executionRules(false, "project", [], [])).toContainEqual({
    action: "edit",
    resource: "*",
    effect: "allow",
  });
  const prompt = specialistSessionPrompt(
    dir,
    {
      prompt: "Run the tests",
      assignment: {
        instructions: "QA",
        readOnly: false,
        permissions: { workspace: "read", tools: "project" },
      },
    },
    [],
  );
  expect(prompt).toMatch(/edit and write tools are unavailable/);
  expect(prompt).not.toMatch(/Authorized bounded workspace edits/);
});

it("defaults QA, reviewers and security agents to read + run commands in project rooms", async () => {
  const room = studio("project");
  const modes = Object.fromEntries(
    room.instances.map((a) => [a.name, permissionMode(a.permissions)]),
  );
  expect(modes).toEqual({
    "Project Manager": "read",
    Developer: "edit",
    "QA Tester": "commands",
    "Code Reviewer": "commands",
    "Security Reviewer": "commands",
  });
  // Restricted rooms stay read-only for everyone.
  expect(
    studio("restricted").instances.map((a) => permissionMode(a.permissions)),
  ).toEqual(["read", "read", "read", "read", "read"]);

  // Commands runs are writable assignments: they need a checkpoint.
  const qa = room.instances.find((a) => a.name === "QA Tester")!;
  const snap = await assignment(store, qa.id);
  expect(snap.readOnly).toBe(false);
  expect(snap.permissions).toMatchObject({
    workspace: "read",
    tools: "project",
  });
  const def = (await registryDefinitions(store, room.department.id)).find(
    (d) => d.id === qa.id,
  )!;
  expect(def).toMatchObject({
    access: "commands",
    readOnly: false,
    kind: "specialist",
  });
  expect(def.capabilities?.coding).toBe(false);

  // Library testing and security profiles default the same way.
  const templates = organization(store).templates;
  const library = (discipline: string) =>
    templates.find((t) => t.discipline === discipline && !t.retired)!;
  expect(defaultRoomPermissions(library("testing"), "project")).toEqual(
    permissionsForMode("commands"),
  );
  expect(defaultRoomPermissions(library("security"), "project")).toEqual(
    permissionsForMode("commands"),
  );
  expect(defaultRoomPermissions(library("engineering"), "project")).toEqual(
    permissionsForMode("edit"),
  );
});

it("granting read + run commands requires the owner's project-tools consent", () => {
  const room = studio("project");
  const pm = room.instances.find((a) => a.name === "Project Manager")!;
  const next = {
    ...pm,
    permissions: { ...pm.permissions, ...permissionsForMode("commands") },
  };
  expect(() => saveInstance(store, next)).toThrow(/consent/);
  expect(saveInstance(store, next, true).instance.permissions).toMatchObject({
    workspace: "read",
    tools: "project",
  });
});

it("derives kind, label and accent from discipline instead of Godot roles", async () => {
  expect(agentKind({ baseRole: "dev_manager" })).toBe("coordinator");
  expect(agentKind({ baseRole: "dev_gameplay" })).toBe("specialist");
  expect(agentKind(undefined)).toBe("specialist");
  expect(isCoordinator({ baseRole: "dev_qa" })).toBe(false);
  expect(
    agentRoleLabel({ baseRole: "dev_gameplay", discipline: "engineering" }),
  ).toBe("Engineering");
  expect(agentRoleLabel({ baseRole: "dev_manager", discipline: "local" })).toBe(
    "Coordinator",
  );
  expect(
    disciplineAccent({ baseRole: "dev_gameplay", discipline: "testing" }),
  ).not.toBe(devRoles.find((r) => r.id === "dev_gameplay")!.accent);
  expect(disciplineAccent({ discipline: "unknown-thing" })).toBe(
    disciplineAccent({ discipline: "unknown-thing" }),
  );
  const room = studio("project");
  const defs = await registryDefinitions(store, room.department.id);
  const dev = defs.find(
    (d) => d.templateId === localAgentTemplateId("developer"),
  )!;
  expect(dev.roleLabel).not.toMatch(/Gameplay/);
  expect(dev.accent).toBe(disciplineAccent({ discipline: "local" }));
  expect(defs.find((d) => d.kind === "coordinator")?.name).toBe(
    "Project Manager",
  );
});

it("ignores project agent_setup role files outside the legacy Godot setup", async () => {
  await writeFile(
    path.join(dir, "AGENTS.md"),
    "| `room_qa` | QA specialist |\n",
  );
  await mkdir(path.join(dir, "agent_setup", "agents"), { recursive: true });
  await writeFile(
    path.join(dir, "agent_setup", "agents", "room_qa.toml"),
    'developer_instructions = """Godot QA steps"""',
  );
  const project = config.projects[0];
  const qa = (await discoverAgents(project)).find((a) => a.id === "dev_qa")!;
  expect(qa.projectAgentIds).toEqual([]);
  expect(qa.instructions).not.toContain("Godot QA steps");
  config.legacyGodot = true;
  const legacyQa = (await discoverAgents(project)).find(
    (a) => a.id === "dev_qa",
  )!;
  expect(legacyQa.projectAgentIds).toEqual(["room_qa"]);
  expect(legacyQa.instructions).toContain("Godot QA steps");
});
