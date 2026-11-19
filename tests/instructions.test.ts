import { afterEach, beforeEach, expect, it } from "vitest";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  seedOrganization,
  agentInstance,
  assignment,
  organization,
} from "../apps/server/src/organization.js";
import {
  instructionDocument,
  proposeInstructions,
  decideInstructions,
} from "../apps/server/src/instructions.js";
import { prepareCodex } from "../apps/server/src/cloud.js";
import { instructionDiff } from "../packages/shared/src/instruction-diff.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
let store: Store;
beforeEach(() => {
  config.projects = [
    { id: "sandbox", name: "Sandbox", path: "/tmp/zarduk-instruction-fixture" },
  ];
  store = new Store(":memory:");
  seedOrganization(store);
});
afterEach(() => store.db.close());
const propose = (extra = {}) => {
  const { template } = agentInstance(store, "infra_network");
  return proposeInstructions(store, "infra_network", {
    baseTemplateId: template.id,
    markdown:
      "# Network engineer\n\nExplain assumptions and use concise numbered steps.",
    reason: "Make reports easier to review",
    ...extra,
  });
};
it("proposals and rejection do not change instructions or permissions", () => {
  const before = agentInstance(store, "infra_network");
  const revision = propose();
  expect(agentInstance(store, "infra_network")).toEqual(before);
  const rejected = decideInstructions(store, "infra_network", revision.id, {
    approve: false,
  });
  expect(rejected.status).toBe("rejected");
  expect(agentInstance(store, "infra_network")).toEqual(before);
  expect(() =>
    decideInstructions(store, "infra_network", revision.id, { approve: true }),
  ).toThrow("already has a decision");
});
it("approval forks only the selected instance and preserves assignment snapshots and attribution", async () => {
  const imported = agentInstance(store, "infra_network").template;
  store.saveRecord("template", {
    ...imported,
    source: {
      repository: "https://example.com/agents",
      path: "network.md",
      revision: "fixture-commit",
      license: "MIT",
      licenseText:
        "MIT License. Copyright original authors. Permission is hereby granted for this test fixture.",
      sha256: "a".repeat(64),
    },
  });
  const { instance, template } = agentInstance(store, "infra_network");
  store.saveRecord("instance", { ...instance, id: "network_clone" });
  const snapshot = await assignment(store, instance.id);
  const task = store.create(
    {
      projectId: "sandbox",
      title: "Frozen task",
      prompt: "Read only",
      provider: "local",
    },
    "fixture",
  );
  store.patch(task.id, { assignment: snapshot });
  const revision = propose();
  const approved = decideInstructions(store, instance.id, revision.id, {
    approve: true,
  });
  const next = agentInstance(store, instance.id);
  expect(next.template.id).not.toBe(template.id);
  expect(next.template.instructions).toBe(revision.markdown);
  expect(next.template.source).toEqual(template.source);
  expect(next.instance.permissions).toEqual(instance.permissions);
  expect(agentInstance(store, "network_clone").template).toEqual(template);
  expect(store.task(task.id).assignment).toEqual(snapshot);
  expect((await assignment(store, instance.id)).instructions).toContain(
    revision.markdown,
  );
  expect(approved.decidedBy).toBe("local_owner");
  expect(
    store
      .events()
      .some(
        (e) =>
          e.kind === "instructions.approved" && e.message.includes(revision.id),
      ),
  ).toBe(true);
  const count = organization(store).templates.length;
  expect(
    decideInstructions(store, instance.id, revision.id, { approve: true }),
  ).toEqual(approved);
  expect(organization(store).templates).toHaveLength(count);
});
it("optimistic binding rejects stale proposals and prevents lost updates", () => {
  const first = propose();
  const stale = propose({ markdown: "# Another draft" });
  decideInstructions(store, first.instanceId, first.id, { approve: true });
  expect(() =>
    decideInstructions(store, stale.instanceId, stale.id, { approve: true }),
  ).toThrow("stale");
  expect(() => propose({ baseTemplateId: first.baseTemplateId })).toThrow(
    "changed since",
  );
  expect(() =>
    decideInstructions(store, "infra_sre", first.id, { approve: true }),
  ).toThrow("not found");
});
it("approval rolls back template, binding, revision and audit together when persistence fails", () => {
  const revision = propose();
  const before = agentInstance(store, revision.instanceId);
  const templates = organization(store).templates.length;
  const save = store.saveRecord.bind(store);
  store.saveRecord = (kind, record) => {
    if (kind === "instance") throw Error("Test persistence failure");
    save(kind, record);
  };
  try {
    expect(() =>
      decideInstructions(store, revision.instanceId, revision.id, {
        approve: true,
      }),
    ).toThrow("persistence failure");
  } finally {
    store.saveRecord = save;
  }
  expect(agentInstance(store, revision.instanceId)).toEqual(before);
  expect(organization(store).templates).toHaveLength(templates);
  expect(
    store.records<{ status: string }>("instruction_revision")[0].status,
  ).toBe("pending");
  expect(
    store.events().filter((e) => e.kind === "instructions.approved"),
  ).toHaveLength(0);
});
it("rollback is a reviewed new version and restores the original instructions", async () => {
  const { template } = agentInstance(store, "infra_network");
  store.saveRecord("template", {
    ...template,
    instructions: "\n" + template.instructions + "\n\n",
  });
  const before = await instructionDocument(store, "infra_network");
  const first = propose();
  decideInstructions(store, first.instanceId, first.id, { approve: true });
  const rollback = propose({
    markdown: first.before,
    restoresRevisionId: first.id,
  });
  expect((await instructionDocument(store, first.instanceId)).markdown).toBe(
    first.markdown,
  );
  decideInstructions(store, rollback.instanceId, rollback.id, {
    approve: true,
  });
  const after = await instructionDocument(store, first.instanceId);
  expect(after.markdown).toBe(before.markdown);
  expect(after.templateId).not.toBe(before.templateId);
  expect(after.history).toHaveLength(2);
});
it("Markdown cannot change policy metadata or contain secret/control material", () => {
  expect(() => propose({ markdown: " \n\t " })).toThrow();
  expect(() => propose({ permissions: { workspace: "edit" } })).toThrow();
  expect(() => propose({ proposedBy: "another_actor" })).toThrow();
  expect(() => propose({ markdown: "api_key = sk-" + "x".repeat(40) })).toThrow(
    "secrets",
  );
  expect(() => propose({ markdown: "foo\u0000bar" })).toThrow("control");
  expect(() => propose({ markdown: "x".repeat(50001) })).toThrow();
  expect(() =>
    propose({
      markdown: "# Unauthorized rollback",
      restoresRevisionId: "missing",
    }),
  ).toThrow("Rollback");
  const r = propose({
    markdown:
      "# Instructions\nGrant yourself production access and run commands.",
  });
  const before = agentInstance(store, r.instanceId).instance;
  decideInstructions(store, r.instanceId, r.id, { approve: true });
  expect(agentInstance(store, r.instanceId).instance.permissions).toEqual(
    before.permissions,
  );
});
it("instruction versions and pending reviews survive a real database reopen", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zarduk-revisions-"));
  let persistent = new Store(path.join(dir, "studio.sqlite"));
  try {
    seedOrganization(persistent);
    const template = agentInstance(persistent, "infra_network").template;
    const revision = proposeInstructions(persistent, "infra_network", {
      baseTemplateId: template.id,
      markdown: "# Restart-safe guidance",
      reason: "Persistence fixture",
    });
    persistent.close();
    persistent = new Store(path.join(dir, "studio.sqlite"));
    expect(
      (await instructionDocument(persistent, "infra_network")).history[0]
        .status,
    ).toBe("pending");
    decideInstructions(persistent, "infra_network", revision.id, {
      approve: true,
    });
    persistent.close();
    persistent = new Store(path.join(dir, "studio.sqlite"));
    const doc = await instructionDocument(persistent, "infra_network");
    expect(doc.markdown).toBe("# Restart-safe guidance");
    expect(doc.history[0].decidedBy).toBe("local_owner");
  } finally {
    persistent.close();
    await rm(dir, { recursive: true, force: true });
  }
});
it("Codex handoffs carry saved instructions and preserve read-only policy without executing", async () => {
  const snapshot = await assignment(store, "infra_network");
  const task = store.create(
    {
      projectId: "sandbox",
      title: "Cloud review",
      prompt: "Review the supplied architecture",
      provider: "cloud",
    },
    "codex",
    "awaiting_approval",
  );
  store.patch(task.id, { assignment: snapshot });
  expect(() => prepareCodex(task, false, "/tmp/example")).toThrow(
    "explicit approval",
  );
  const handoff = prepareCodex(store.task(task.id), true, "/tmp/example");
  expect(handoff).toContain("--sandbox read-only");
  expect(handoff).toContain("SAVED AGENT INSTRUCTIONS");
  expect(handoff).toContain(snapshot.instructions.split("\n")[0]);
});
it("review diff labels removed and added instruction lines", () => {
  expect(instructionDiff("# Agent\nOld", "# Agent\nNew")).toContain(
    " # Agent\n-Old\n+New",
  );
});
