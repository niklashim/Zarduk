import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "../apps/server/src/config.js";
import { Store } from "../apps/server/src/store.js";

it("clears only terminal history, preserves task bytes/logs/dependencies, persists and restores", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-history-"));
  const file = path.join(dir, "db.sqlite");
  let store = new Store(file);
  try {
    const finished = store.create(
      {
        projectId: "workspace",
        title: "Completed",
        prompt: "fixture",
        provider: "local",
      },
      "fixture",
      "completed",
    );
    const failed = store.create(
      {
        projectId: "workspace",
        title: "Failed",
        prompt: "fixture",
        provider: "local",
      },
      "fixture",
      "failed",
    );
    const states = [
      "running",
      "connecting",
      "validating",
      "queued",
      "awaiting_approval",
      "waiting_dependency",
      "blocked",
    ] as const;
    const ongoing = states.map((state) =>
      store.create(
        {
          projectId: "workspace",
          title: state,
          prompt: "fixture",
          provider: "local",
          dependencies: [finished.id],
        },
        "fixture",
        state,
      ),
    );
    const before = JSON.stringify(store.tasks()),
      logs = store.events(0, finished.id);
    expect(
      store.clearHistory([finished.id, failed.id, ...ongoing.map((t) => t.id)]),
    ).toEqual(expect.arrayContaining([finished.id, failed.id]));
    expect(store.clearedTaskIds()).toHaveLength(2);
    expect(JSON.stringify(store.tasks())).toBe(before);
    expect(store.events(0, finished.id)).toEqual(logs);
    expect(store.clearHistory([finished.id])).toEqual([]);
    store.close();
    store = new Store(file);
    expect(store.clearedTaskIds()).toEqual(
      expect.arrayContaining([finished.id, failed.id]),
    );
    expect(store.task(ongoing[0].id).dependencies).toEqual([finished.id]);
    expect(store.restoreHistory([finished.id, failed.id])).toHaveLength(2);
    expect(store.clearedTaskIds()).toEqual([]);
  } finally {
    store.close();
    rmSync(dir, { force: true, recursive: true });
  }
});

it("backfills folder-based references once and continues separate sequences after restart", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-references-"));
  const file = path.join(dir, "db.sqlite");
  const projects = config.projects;
  config.projects = [
    { id: "room", name: "Game", path: path.join(dir, "the_room") },
  ];
  let store = new Store(file);
  try {
    const input = {
      projectId: "room",
      title: "Fixture",
      prompt: "Fixture",
      provider: "local",
    } as const;
    const epic = {
      requestId: crypto.randomUUID(),
      phase: "closed",
      outline: [],
      managerCodex: false,
    } as const;
    const insert = store.db.prepare("INSERT INTO tasks VALUES (?, ?)");
    insert.run(
      "old-epic",
      JSON.stringify({
        ...input,
        epic,
        id: "old-epic",
        createdAt: "2026-01-01",
        schemaVersion: 3,
      }),
    );
    insert.run(
      "old-task",
      JSON.stringify({
        ...input,
        id: "old-task",
        epicId: "old-epic",
        createdAt: "2026-01-02",
        schemaVersion: 3,
      }),
    );
    store.backfillTaskReferences();
    expect(store.task("old-epic").reference).toBe("EPIC-the_room-001");
    expect(store.task("old-task")).toMatchObject({
      reference: "TASK-the_room-001",
      epicId: "old-epic",
    });

    store.close();
    store = new Store(file);
    store.backfillTaskReferences();
    expect(store.task("old-epic").reference).toBe("EPIC-the_room-001");
    expect(
      store.create({ ...input, epic: { ...epic, outline: [] } }, "fixture")
        .reference,
    ).toBe("EPIC-the_room-002");
    expect(store.create(input, "fixture").reference).toBe("TASK-the_room-002");
  } finally {
    store.close();
    config.projects = projects;
    rmSync(dir, { force: true, recursive: true });
  }
});

it("keeps legacy room history scoped and takes intake requests in submission order", () => {
  const store = new Store(":memory:");
  try {
    const input = {
      projectId: "workspace",
      title: "request",
      prompt: "review",
      provider: "local" as const,
    };
    const first = store.create(input, "fixture", "draft");
    const second = store.create(
      { ...input, departmentId: "game" },
      "fixture",
      "draft",
    );
    store.create({ ...input, departmentId: "studio" }, "fixture", "draft");
    store.create({ ...input, projectId: "other" }, "fixture", "draft");
    expect(
      store
        .roomTasks({ projectId: "workspace", departmentId: "game" })
        .map((t) => t.id),
    ).toEqual([second.id, first.id]);
    for (const task of [second, first])
      store.patch(task.id, {
        intake: {
          requestId: task.id,
          fingerprint: "fixture",
          originalPrompt: task.prompt,
          phase: "queued",
        },
      });
    expect(store.nextIntake()?.id).toBe(first.id);
    store.transition(first.id, "cancelled");
    expect(store.nextIntake()?.id).toBe(second.id);
  } finally {
    store.close();
  }
});
