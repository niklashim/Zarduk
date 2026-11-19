import { beforeEach, afterEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  seedOrganization,
  organization,
  assignment,
} from "../apps/server/src/organization.js";
import { migrateGeneralWorkspace } from "../apps/server/src/workspace-migration.js";
import {
  previewTeamUpgrade,
  applyTeamUpgrade,
} from "../apps/server/src/agency-team.js";
import { inference } from "../apps/server/src/inference.js";
let store: Store;
beforeEach(() => {
  config.projects = [
    {
      id: "workspace",
      name: "Workspace",
      path: "/private/tmp/zarduk-agency-team-fixture",
    },
  ];
  store = new Store(":memory:");
  seedOrganization(store);
  migrateGeneralWorkspace(store);
  const template = organization(store).templates.find(
    (t) => t.id === "template_infra_manager",
  )!;
  for (const [id, name] of [
    ["agency_coordinator", "Project Shepherd"],
    ["agency_engineer", "DevOps Automator"],
  ])
    store.saveRecord("template", {
      ...template,
      id,
      name,
      baseRole: "dev_gameplay",
      role: "profile_imported",
      skillIds: [],
      instructions:
        "# Full GitHub profile\n" + "x".repeat(21000) + "PROFILE_END",
      source: {
        repository: "https://github.com/msitarzewski/agency-agents",
        path: `engineering/${id}.md`,
        revision: "a".repeat(40),
        license: "MIT",
        licenseText:
          "MIT License. Permission is hereby granted to use this public test fixture with attribution.",
        sha256: "b".repeat(64),
      },
      createdAt: new Date().toISOString(),
    });
});
afterEach(() => store.close());
const changes = () =>
  ["infra_manager", "infra_devops"].map((id, i) => ({
    instanceId: id,
    expectedTemplateId: organization(store).instances.find((a) => a.id === id)!
      .templateId,
    sourceTemplateId: i === 0 ? "agency_coordinator" : "agency_engineer",
  }));
it("previews full attributed profiles without changing the team", () => {
  const before = organization(store),
    p = previewTeamUpgrade(store, changes());
  expect(p[0]).toMatchObject({
    name: "Project Shepherd",
    baseRole: "dev_manager",
  });
  expect(p[0].profileCharacters).toBeGreaterThan(21000);
  expect(organization(store)).toEqual(before);
});
it("replaces profiles atomically, preserves manager identity, settings, custom skills and historical tasks", async () => {
  const org = organization(store),
    a = org.instances.find((a) => a.id === "infra_devops")!;
  store.saveRecord("instance", {
    ...a,
    skillIds: [...a.skillIds, "custom_owner_skill"],
  });
  const frozen = await assignment(store, "infra_manager");
  const t = store.create(
    {
      projectId: "workspace",
      title: "Historical approved scope",
      prompt: "Do not execute",
      provider: "cloud",
      agentInstanceId: "infra_manager",
    },
    "original-model",
    "awaiting_approval",
  );
  store.patch(t.id, { assignment: frozen });
  const priorTask = store.task(t.id);
  const original = organization(store),
    request = { requestId: randomUUID(), confirm: true, changes: changes() };
  const upgraded = applyTeamUpgrade(store, request);
  expect(upgraded.changes).toHaveLength(2);
  const next = organization(store);
  for (const change of upgraded.changes) {
    const old = original.instances.find((a) => a.id === change.instanceId)!,
      agent = next.instances.find((a) => a.id === change.instanceId)!,
      template = next.templates.find((t) => t.id === agent.templateId)!;
    expect(agent.permissions).toEqual(old.permissions);
    expect(agent.preferredProvider).toBe(old.preferredProvider);
    expect(agent.preferredModel).toBe(old.preferredModel);
    expect(agent.executionTool).toBe(old.executionTool);
    expect(template.instructions).toContain("PROFILE_END");
    expect(template.source?.license).toBe("MIT");
    expect(template.role).toBe(
      original.templates.find((t) => t.id === old.templateId)!.role,
    );
  }
  expect(
    next.templates.find(
      (t) =>
        t.id ===
        next.instances.find((a) => a.id === "infra_manager")!.templateId,
    )!.baseRole,
  ).toBe("dev_manager");
  expect(next.instances.find((a) => a.id === "infra_devops")!.skillIds).toEqual(
    ["custom_owner_skill"],
  );
  expect(store.task(t.id)).toEqual(priorTask);
  expect(
    next.templates.find((t) => t.id === frozen.templateId)!.instructions,
  ).toBe(
    original.templates.find((t) => t.id === frozen.templateId)!.instructions,
  );
  expect(applyTeamUpgrade(store, request)).toEqual(upgraded);
  expect(organization(store).templates).toHaveLength(next.templates.length);
  expect(() =>
    applyTeamUpgrade(store, { ...request, changes: [request.changes[0]] }),
  ).toThrow(/request ID already/);
});
it("rejects stale, duplicate, untrusted or expanded-permission requests without partial changes", () => {
  const before = organization(store),
    input = changes();
  expect(() =>
    applyTeamUpgrade(store, {
      requestId: randomUUID(),
      confirm: true,
      changes: [input[0], { ...input[1], expectedTemplateId: "stale" }],
    }),
  ).toThrow(/instructions changed/);
  expect(organization(store)).toEqual(before);
  expect(() => previewTeamUpgrade(store, [input[0], input[0]])).toThrow(
    /Duplicate/,
  );
  expect(() =>
    applyTeamUpgrade(store, {
      requestId: randomUUID(),
      confirm: true,
      changes: input,
      permissions: { shell: true },
    }),
  ).toThrow();
  store.saveRecord("template", {
    ...before.templates.find((t) => t.id === "agency_engineer")!,
    source: undefined,
  });
  expect(() => previewTeamUpgrade(store, input)).toThrow(/attributed/);
});
it("refuses changes while affected agents or the manager are working", () => {
  const release = inference.acquire("fixture manager");
  try {
    expect(() =>
      applyTeamUpgrade(store, {
        requestId: randomUUID(),
        confirm: true,
        changes: changes(),
      }),
    ).toThrow(/active manager/);
  } finally {
    release();
  }
  store.create(
    {
      projectId: "workspace",
      title: "Running fixture",
      prompt: "Fixture only",
      provider: "cloud",
      agentInstanceId: "infra_devops",
    },
    "fixture",
    "running",
  );
  expect(() =>
    applyTeamUpgrade(store, {
      requestId: randomUUID(),
      confirm: true,
      changes: changes(),
    }),
  ).toThrow(/agent is running/);
});
