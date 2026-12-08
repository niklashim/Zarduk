import { expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { filterEvents, isProblem } from "../apps/web/src/activity-log.js";
import { Store } from "../apps/server/src/store.js";
import type { StudioEvent } from "../packages/shared/src/types.js";

const event = (
  id: number,
  kind: string,
  message: string,
  taskId: string | null,
) =>
  ({
    id,
    kind,
    message,
    taskId,
    createdAt: new Date(1e12 + id * 60000).toISOString(),
  }) as StudioEvent;
const events = [
  event(1, "task.running", "Fix checkout: running", "t1"),
  event(
    2,
    "opencode.text",
    JSON.stringify({ type: "text", part: { text: "Reading cart.ts" } }),
    "t1",
  ),
  event(3, "files.changed", "1 file(s) changed: cart.ts", "t1"),
  event(4, "task.failed", "Review: tests failed", "t2"),
  event(5, "stderr", "boom", "t2"),
  event(6, "model.default_changed", "Local model for everything: x", null),
];
const agentOf = (e: StudioEvent) =>
  e.taskId === "t1" ? "Developer" : e.taskId === "t2" ? "QA Tester" : undefined;
const base: Parameters<typeof filterEvents>[2] = {
  category: "all",
  agent: "",
  taskId: "",
  problems: false,
  hideOutput: false,
  since: 0,
  query: "",
};
const ids = (filters: Partial<typeof base>) =>
  filterEvents(events, agentOf, { ...base, ...filters }).map((e) => e.id);

it("filters the log by agent, task, type, problems, time and text", () => {
  expect(ids({})).toEqual([6, 5, 4, 3, 2, 1]); // newest first
  expect(ids({ agent: "Developer" })).toEqual([3, 2, 1]);
  expect(ids({ agent: "__system" })).toEqual([6]);
  expect(ids({ taskId: "t2" })).toEqual([5, 4]);
  expect(ids({ category: "files" })).toEqual([3]);
  expect(ids({ category: "output" })).toEqual([5, 2]);
  expect(ids({ problems: true })).toEqual([5, 4]);
  // Step-by-step output is hidden, but an error line stays.
  expect(ids({ hideOutput: true })).toEqual([6, 5, 4, 3, 1]);
  expect(ids({ since: Date.parse(events[3].createdAt) })).toEqual([6, 5, 4]);
  // Search reads the words of agent output, not its stored JSON.
  expect(ids({ query: "reading cart" })).toEqual([2]);
  expect(ids({ query: "qa tester" })).toEqual([5, 4]);
  expect(ids({ agent: "Developer", problems: true })).toEqual([]);
  expect(isProblem(events[0])).toBe(false);
});

it("pages back through older events", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-log-"));
  const store = new Store(path.join(dir, "db.sqlite"));
  for (let i = 1; i <= 7; i++) store.event(null, "note", `n${i}`);
  const newest = store.eventsBefore(0, 3);
  expect(newest.map((e) => e.message)).toEqual(["n5", "n6", "n7"]);
  expect(store.eventsBefore(newest[0].id, 3).map((e) => e.message)).toEqual([
    "n2",
    "n3",
    "n4",
  ]);
  expect(store.eventsBefore(1, 3)).toEqual([]);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
