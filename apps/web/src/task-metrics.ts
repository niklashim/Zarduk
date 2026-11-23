import type { Task } from "../../../packages/shared/src/types.js";

export function taskDuration(task: Task, now = Date.now()) {
  if (!task.startedAt) return "Not started";
  const seconds = Math.max(
    0,
    Math.floor(
      ((task.finishedAt ? Date.parse(task.finishedAt) : now) -
        Date.parse(task.startedAt)) /
        1000,
    ),
  );
  return seconds >= 60
    ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${seconds}s`;
}
export function taskTokens(task: Task) {
  if (
    !task.usage ||
    (task.usage.inputTokens === undefined &&
      task.usage.outputTokens === undefined)
  )
    return "Not reported";
  return `${task.usage.inputTokens === undefined ? "—" : task.usage.inputTokens.toLocaleString()} in / ${task.usage.outputTokens === undefined ? "—" : task.usage.outputTokens.toLocaleString()} out`;
}

export function taskStateLabel(task: Task) {
  if (task.state === "awaiting_approval" && task.approvalType === "manager")
    return task.epic
      ? "Awaiting Codex review approval"
      : "Awaiting Codex routing approval";
  if (task.epic)
    return {
      queued: "Waiting for Project Manager",
      coordinating: task.epic.activeTaskId
        ? "Reviewing handoff"
        : "Planning epic",
      working: "Subtask in progress",
      awaiting_owner: "Ready for your review",
      blocked: "Epic needs attention",
      cancelled: "Epic cancelled",
      closed: "Epic closed",
    }[task.epic.phase];
  if (task.intake && task.state === "draft")
    return {
      queued: "Waiting for manager",
      routing: "Routing",
      queued_preparation: "Waiting for preparation",
      preparing: "Preparing plan",
      awaiting_review: "Review ready",
      failed: "Preparation failed",
    }[task.intake.phase];
  return task.state === "blocked" &&
    task.approvalDecision === "approved_handoff"
    ? "Manual run pending"
    : task.state.replaceAll("_", " ");
}
