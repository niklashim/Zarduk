import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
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
