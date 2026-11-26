import { expect, it } from "vitest";
import { taskSummary } from "../apps/server/src/task-summary.js";

const task = {
  id: "t1",
  title: "Fix the cart",
  prompt: "Fix the cart totals",
  state: "completed",
  result: "Done",
  changes: [{ path: "cart.ts", kind: "modified" }],
  diffs: [{ path: "cart.ts", patch: "-a\n+b" }],
  assignment: { instanceName: "Developer", instructions: "x".repeat(20000) },
  routing: { prompt: "y".repeat(5000), reason: "fits", reviewedAgents: [{}] },
  intake: { originalPrompt: "Fix the cart totals" },
} as any;

it("keeps what cards show and drops bulky detail from the live snapshot", () => {
  const s = taskSummary(task) as any;
  expect(s).toMatchObject({
    title: "Fix the cart",
    prompt: "Fix the cart totals",
    result: "Done",
  });
  expect(s.diffs).toBeUndefined();
  expect(s.assignment).toMatchObject({
    instanceName: "Developer",
    instructions: "",
  });
  expect(s.routing).toMatchObject({ reason: "fits", prompt: "" });
  expect(s.routing.reviewedAgents).toBeUndefined();
  expect(s.changes).toHaveLength(1);
  expect(JSON.stringify(s).length).toBeLessThan(1000);
  // The stored task itself is untouched.
  expect(task.assignment.instructions).toHaveLength(20000);
});

it("reduces cleared tasks to what counting and restoring need", () => {
  const s = taskSummary(task, true) as any;
  expect(s).toMatchObject({
    id: "t1",
    title: "Fix the cart",
    state: "completed",
    prompt: "",
  });
  expect(s.assignment).toBeUndefined();
  expect(s.result).toBeUndefined();
});
