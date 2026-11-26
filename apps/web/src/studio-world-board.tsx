import type { Task } from "../../../packages/shared/src/types.js";

/** Where one epic stage stands, derived from its subtasks. */
export type StageStatus = "todo" | "active" | "waiting" | "done" | "attention";

export const stageLabels: Record<StageStatus, string> = {
  todo: "Not started",
  active: "In progress",
  waiting: "Waiting for you",
  done: "Done",
  attention: "Needs attention",
};

/** Pixel-board colours per stage status (kept literal: they carry meaning). */
export const stageColors: Record<StageStatus, string> = {
  todo: "#6f6585",
  active: "#73e1b0",
  waiting: "#efbc72",
  done: "#87daa4",
  attention: "#f18a9d",
};

function statusOf(task: Task): StageStatus {
  switch (task.state) {
    case "awaiting_approval":
      return "waiting";
    case "connecting":
    case "running":
    case "validating":
      return "active";
    case "completed":
      return "done";
    case "failed":
    case "interrupted":
    case "cancelled":
    case "blocked":
      return "attention";
    default:
      return task.intake?.phase === "preparing" ? "active" : "todo";
  }
}

export interface EpicStage {
  index: number;
  name: string;
  status: StageStatus;
  /** The most recent subtask for this stage, if one was assigned. */
  task?: Task;
}

export function epicStages(epic: Task, tasks: Task[]): EpicStage[] {
  const outline = epic.epic?.outline || [];
  const children = tasks.filter((t) => t.epicId === epic.id);
  return outline.map((name, index) => {
    const own = children
      .filter((t) => t.epicStage === index)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const active = own.find((t) => t.id === epic.epic?.activeTaskId);
    const task = active || own[0];
    return { index, name, task, status: task ? statusOf(task) : "todo" };
  });
}

export interface OwnerWait {
  /** The task the owner acts on. */
  task: Task;
  /** The epic it belongs to, when it is an epic stage. */
  epic?: Task;
  reason: string;
}

/**
 * Everything in the room that waits for the owner, with a plain reason, so
 * the board can say which item needs a decision rather than just "review".
 */
export function ownerWaits(current: Task[], tasks: Task[]): OwnerWait[] {
  const waits: OwnerWait[] = [];
  for (const task of current) {
    const epic = task.epicId
      ? tasks.find((t) => t.id === task.epicId)
      : undefined;
    if (task.epic?.phase === "awaiting_owner")
      waits.push({
        task,
        reason: "Epic finished: approve and close it, or send feedback",
      });
    else if (task.epic?.phase === "blocked")
      waits.push({
        task,
        reason: "Epic stopped: resume it or send feedback",
      });
    else if (task.state === "awaiting_approval") {
      const stage =
        epic && task.epicStage !== undefined
          ? epic.epic?.outline[task.epicStage]
          : undefined;
      const what =
        task.approvalType === "cloud"
          ? "Cloud run needs your approval"
          : task.approvalType === "manager"
            ? "Codex manager step needs your approval"
            : task.approvalType === "risk"
              ? "Risky change needs your approval"
              : "Approve this step to run it";
      waits.push({
        task,
        epic,
        reason:
          stage !== undefined
            ? `Stage ${task.epicStage! + 1} · ${stage}: ${what.toLowerCase()}`
            : what,
      });
    } else if (task.intake?.phase === "awaiting_review")
      waits.push({ task, reason: "Plan ready for your review" });
  }
  return waits;
}

export function EpicStages({
  epic,
  tasks,
  onTask,
  onEpic = () => onTask(epic.id),
}: {
  epic: Task;
  tasks: Task[];
  onTask: (id: string) => void;
  /** A stage with no subtask yet; defaults to opening the epic itself. */
  onEpic?: () => void;
}) {
  const stages = epicStages(epic, tasks);
  if (!stages.length) return null;
  const done = stages.filter((s) => s.status === "done").length;
  return (
    <div className="board-stages">
      <div className="board-stage-progress" aria-hidden="true">
        {stages.map((stage) => (
          <span key={stage.index} className={`stage-pip ${stage.status}`} />
        ))}
        <small>
          {done}/{stages.length} stages done
        </small>
      </div>
      <ol aria-label={`Stages of ${epic.title}`}>
        {stages.map((stage) => (
          <li key={stage.index} className={`board-stage ${stage.status}`}>
            <span className="stage-number">{stage.index + 1}</span>
            <span className="stage-name">
              {/* A stage without a subtask yet opens the epic, where the
                  manager's plan and the stage assignment happen. */}
              <button
                type="button"
                className="text-button"
                onClick={() => (stage.task ? onTask(stage.task.id) : onEpic())}
                title={
                  stage.task
                    ? stage.task.title
                    : `Not assigned yet: open ${epic.title}`
                }
              >
                {stage.name}
              </button>
            </span>
            <span className="stage-status">{stageLabels[stage.status]}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
