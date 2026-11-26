import { beforeEach, afterEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  seedOrganization,
  organization,
} from "../apps/server/src/organization.js";
import { createStudio } from "../apps/server/src/studios.js";
import { godotStudioTeam } from "../packages/shared/src/studio-presets.js";
import { permissionMode } from "../packages/shared/src/organization.js";

let store: Store;
beforeEach(() => {
  config.projects = [
    { id: "workspace", name: "Workspace", path: "/tmp/zarduk-studios-fixture" },
  ];
  store = new Store(":memory:");
  seedOrganization(store);
  const base = organization(store).templates[0];
  godotStudioTeam.forEach((slot, i) =>
    store.saveRecord("template", {
      ...base,
      id: `agency_fixture_${i}`,
      name: `Profile ${i}`,
      baseRole: "dev_gameplay",
      instructions: "# Complete imported instructions\n" + "x".repeat(22000),
      skillIds: [],
      source: {
        repository: "https://github.com/msitarzewski/agency-agents",
        path: slot.path,
        revision: "a".repeat(40),
        license: "MIT",
        licenseText:
          "MIT License. Permission is hereby granted to use this attributed testing fixture.",
        sha256: "b".repeat(64),
      },
    }),
  );
});
afterEach(() => store.close());
const input = (extra = {}) => ({
  requestId: randomUUID(),
  name: "Godot Studio",
  projectId: "workspace",
  team: "godot",
  ...extra,
});

it("creates the full Godot team atomically with a real coordinator, full attributed instructions and no executions", () => {
  const before = organization(store),
    tasks = store.tasks();
  const request = input();
  const result = createStudio(store, request);
  expect(result.instances).toHaveLength(9);
  const next = organization(store);
  expect(
    result.instances.filter(
      (a) =>
        next.templates.find((t) => t.id === a.templateId)?.baseRole ===
        "dev_manager",
    ),
  ).toHaveLength(1);
  for (const a of result.instances) {
    const t = next.templates.find((t) => t.id === a.templateId)!;
    expect(t.instructions).toContain("x".repeat(22000));
    expect(t.source?.license).toBe("MIT");
    expect(a.permissions).toEqual({
      projectIds: ["workspace"],
      workspace: "read",
      tools: "restricted",
      sensitive: [],
    });
    expect(a.executionTool).toBe("opencode");
  }
  for (const a of before.instances)
    expect(next.instances.find((n) => n.id === a.id)).toEqual(a);
  expect(store.tasks()).toEqual(tasks);
  expect(createStudio(store, request)).toEqual(result);
  expect(organization(store)).toEqual(next);
  expect(() => createStudio(store, { ...request, name: "Other" })).toThrow(
    /ID already/,
  );
  expect(() => createStudio(store, input({ name: "godot studio" }))).toThrow(
    /already exists/,
  );
});
it("requires authorized scope and explicit project-tool consent; empty rooms need no imported profiles", () => {
  expect(() => createStudio(store, input({ projectId: "unknown" }))).toThrow(
    /authorized/,
  );
  expect(() =>
    createStudio(store, input({ executionAccess: "project" })),
  ).toThrow(/Approve project/);
  expect(() =>
    createStudio(store, input({ permissions: { secrets: true } })),
  ).toThrow();
  const room = createStudio(store, input({ team: "empty" }));
  expect(room.instances).toEqual([]);
  const coding = createStudio(
    store,
    input({
      name: "Coding",
      executionAccess: "project",
      approveWorkspaceEdits: true,
    }),
  );
  const templates = organization(store).templates;
  const access = (role: string) =>
    coding.instances
      .filter(
        (a) => templates.find((t) => t.id === a.templateId)?.baseRole === role,
      )
      .map((a) => permissionMode(a.permissions));
  // Coordinators never execute; the QA profile reads and runs commands only.
  expect(access("dev_manager")).toEqual(["read"]);
  expect(access("dev_qa")).toEqual(["commands"]);
  expect(
    coding.instances.filter((a) => permissionMode(a.permissions) === "edit"),
  ).toHaveLength(7);
  expect(coding.instances.every((a) => !a.permissions.sensitive.length)).toBe(
    true,
  );
});
it("missing profiles and persistence failure leave no partial rooms, agents or template forks", () => {
  const before = organization(store);
  store.saveRecord("template", {
    ...before.templates.find((t) => t.id === "agency_fixture_8")!,
    retired: true,
  });
  const missing = organization(store);
  expect(() => createStudio(store, input())).toThrow(/Import the Agency/);
  expect(organization(store)).toEqual(missing);
  store.saveRecord(
    "template",
    before.templates.find((t) => t.id === "agency_fixture_8")!,
  );
  const save = store.saveRecord.bind(store);
  store.saveRecord = (kind, value) => {
    if (kind === "instance") throw Error("fixture persistence failure");
    save(kind, value);
  };
  try {
    expect(() => createStudio(store, input())).toThrow(/persistence failure/);
  } finally {
    store.saveRecord = save;
  }
  expect(organization(store)).toEqual(before);
});
it("the general starting team adds a coordinator, a developer and QA using compact local profiles", () => {
  const room = createStudio(
    store,
    input({
      name: "Web App",
      team: "general",
      executionAccess: "project",
      approveWorkspaceEdits: true,
    }),
  );
  expect(room.department.description).toBe("Project manager, developer and QA");
  expect(room.instances.map((a) => a.name)).toEqual([
    "Project Manager",
    "Developer",
    "QA Tester",
  ]);
  const templates = organization(store).templates;
  const [pm, dev, qa] = room.instances;
  expect(templates.find((t) => t.id === pm.templateId)).toMatchObject({
    baseRole: "dev_manager",
    discipline: "local",
  });
  // The coordinator never executes, so it never gets edit access.
  expect(pm.permissions).toMatchObject({
    workspace: "read",
    tools: "restricted",
  });
  expect(dev.permissions).toMatchObject({
    workspace: "edit",
    tools: "project",
  });
  // QA runs tests and builds but gets no edit tools.
  expect(qa.permissions).toMatchObject({ workspace: "read", tools: "project" });
  for (const a of room.instances)
    expect(
      templates.find((t) => t.id === a.templateId)!.instructions.length,
    ).toBeLessThan(6000);
  // A second general studio reuses the same templates.
  const again = createStudio(store, input({ name: "API", team: "general" }));
  expect(again.instances.map((a) => a.templateId)).toEqual(
    room.instances.map((a) => a.templateId),
  );
  expect(again.instances.every((a) => a.permissions.workspace === "read")).toBe(
    true,
  );
});
it("adds suggested compact agents next to the starting team, once each", () => {
  const room = createStudio(
    store,
    input({
      name: "Shop",
      team: "general",
      extraAgents: ["frontend_developer", "developer", "devops_engineer"],
    }),
  );
  expect(room.instances.map((a) => a.name)).toEqual([
    "Project Manager",
    "Developer",
    "QA Tester",
    "Frontend Developer",
    "DevOps Engineer",
  ]);
  expect(() =>
    createStudio(store, input({ name: "Bad", extraAgents: ["godot_wizard"] })),
  ).toThrow();
});
