import { expect, it, afterEach } from "vitest";
import { Store } from "../apps/server/src/store.js";
import { discoverAgents } from "../apps/server/src/agents.js";
import {
  canonicalDev,
  devIds,
  projectRoles,
} from "../packages/shared/src/devs.js";
import { sanitizeItems } from "../apps/server/src/plans.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { riskyOperation } from "../apps/server/src/router.js";
const stores: Store[] = [];
it("distinguishes read-only constraints from destructive instructions", () => {
  expect(
    riskyOperation("Review only. Do not create, edit or delete any files."),
  ).toBe(false);
  expect(
    riskyOperation("Do not change scripts, but delete the assets folder."),
  ).toBe(true);
  expect(riskyOperation("Remove old project files.")).toBe(true);
});
afterEach(() => stores.splice(0).forEach((s) => s.close()));
function store() {
  const s = new Store(":memory:");
  stores.push(s);
  return s;
}
it("always provides seven canonical roles and maps legacy combined art/audio safely", async () => {
  const agents = await discoverAgents({
    id: "sandbox",
    name: "Test",
    path: "/does/not/exist",
  });
  expect(agents.map((a) => a.id)).toEqual([...devIds]);
  expect(canonicalDev("room_characters")).toBe("dev_character");
  expect(projectRoles("room_art_audio")).toEqual(["dev_art", "dev_audio"]);
  expect(
    agents.find((a) => a.id === "dev_art")?.capabilities?.imageGeneration,
  ).toBe(false);
});
it("migrates old task JSON with original identifiers and timestamps preserved in a backup", () => {
  const s = store();
  const old = {
    id: "old",
    projectId: "sandbox",
    title: "Old",
    prompt: "Review",
    provider: "local",
    agentId: "room_world",
    state: "completed",
    createdAt: "2020-01-01",
    updatedAt: "2020-01-02",
    model: "old-model",
  };
  // Exercise constructor migration against real SQLite persisted rows.
  const file = "/tmp/studio-migration-" + crypto.randomUUID() + ".sqlite";
  const disk = new Store(file);
  disk.db
    .prepare("INSERT INTO tasks VALUES (?,?)")
    .run(old.id, JSON.stringify(old));
  disk.close();
  const reopened = new Store(file);
  stores.push(reopened);
  expect(reopened.task("old")).toMatchObject({
    agentId: "dev_world",
    projectAgentId: "room_world",
    legacyAgentId: "room_world",
    updatedAt: old.updatedAt,
  });
  expect(
    reopened.db
      .prepare("SELECT data FROM task_migration_backup WHERE id=?")
      .get("old"),
  ).toMatchObject({ data: JSON.stringify(old) });
});
it("rejects cyclic/self/out-of-range plans and corrects unsafe local navigation routing", () => {
  const item = {
    title: "Navigation",
    prompt: "Implement navigation",
    agentId: "dev_world",
    provider: "local",
    dependencies: [],
    priority: 80,
    risk: "high",
    executionTool: "opencode",
    reason: "World work",
  };
  expect(sanitizeItems([item])[0]).toMatchObject({
    provider: "cloud",
    executionTool: "codex",
  });
  expect(() => sanitizeItems([{ ...item, dependencies: [0] }])).toThrow();
  expect(() =>
    sanitizeItems([
      { ...item, dependencies: [1] },
      { ...item, dependencies: [0] },
    ]),
  ).toThrow("cycle");
});
it("keeps draft/queued/approval work across restart and interrupts only active execution", () => {
  const s = store();
  const a = s.create(
    { projectId: "sandbox", title: "a", prompt: "a", provider: "local" },
    "model",
  );
  const b = s.create(
    { projectId: "sandbox", title: "b", prompt: "b", provider: "local" },
    "model",
    "draft",
  );
  s.recover();
  expect(s.task(a.id).state).toBe("queued");
  expect(s.task(b.id).state).toBe("draft");
  s.transition(a.id, "connecting");
  s.recover();
  expect(s.task(a.id).state).toBe("interrupted");
});
it("releases dependencies only after successful completion", () => {
  const s = store();
  const m = new TaskManager(s, "http://127.0.0.1:1");
  const a = s.create(
    { projectId: "s", title: "a", prompt: "a", provider: "cloud" },
    "model",
  );
  const b = s.create(
    {
      projectId: "s",
      title: "b",
      prompt: "b",
      provider: "cloud",
      dependencies: [a.id],
    },
    "model",
  );
  m.reconcileDependencies();
  expect(s.task(b.id).state).toBe("waiting_dependency");
  s.transition(a.id, "running");
  s.transition(a.id, "completed");
  m.reconcileDependencies();
  expect(s.task(b.id).state).toBe("queued");
});
