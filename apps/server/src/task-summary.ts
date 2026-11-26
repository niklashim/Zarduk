import type { Task } from "../../../packages/shared/src/types.js";

/**
 * The live dashboard snapshot is re-sent after every event (each streamed
 * output line is one), so it carries only what lists and cards show. Bulky
 * detail stays one request away: GET /api/tasks/:id returns the full task.
 */
export function taskSummary(task: Task, hidden = false): Task {
  const { diffs: _diffs, ...rest } = task;
  const summary: Task = {
    ...rest,
    // The agent's full instructions are kept on the task for the run itself;
    // the dashboard never shows them from here.
    ...(task.assignment
      ? { assignment: { ...task.assignment, instructions: "" } }
      : {}),
    ...(task.routing
      ? {
          routing: {
            ...task.routing,
            prompt: "",
            reviewedAgents: undefined,
          },
        }
      : {}),
  };
  if (!hidden) return summary;
  // Cleared from history: only counted and restorable, never displayed.
  return {
    ...summary,
    prompt: "",
    result: undefined,
    intake: undefined,
    validation: undefined,
    assignment: undefined,
    routing: undefined,
    preRunGit: undefined,
    changes: [],
  };
}
