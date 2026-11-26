import { useState } from "react";
import {
  ArrowUpLeft,
  Check,
  ClipboardList,
  MessageSquare,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { ReactNode } from "react";
import type { StudioEvent, Task } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";
import { taskStateLabel } from "./task-metrics.js";
import { CloudTaskControls } from "./workflow.js";
import { EpicConversation } from "./conversations.js";

const columns = [
  "To do",
  "In progress",
  "Owner approval",
  "Done",
  "Needs attention",
];

function column(task: Task) {
  switch (task.state) {
    case "draft":
      return task.intake?.phase === "preparing" ? "In progress" : "To do";
    case "queued":
    case "waiting_dependency":
      return "To do";
    case "connecting":
    case "running":
    case "validating":
      return "In progress";
    case "awaiting_approval":
      return "Owner approval";
    case "completed":
      return "Done";
    default:
      return "Needs attention";
  }
}

function Comment({
  author,
  time,
  children,
}: {
  author: string;
  time: string;
  children: ReactNode;
}) {
  return (
    <article className="task-comment">
      <span className="comment-avatar" aria-hidden="true">
        {author.trim().charAt(0)}
      </span>
      <div>
        <header>
          <strong>{author}</strong>
          <time dateTime={time}>
            {new Date(time).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </time>
        </header>
        {children}
      </div>
    </article>
  );
}

export function TaskComments({ task }: { task: Task }) {
  const assignment = task.routing?.reason;
  const report = task.result;
  return (
    <section className="task-comments" aria-label="Task comments">
      <h3>
        <MessageSquare size={15} /> Comments
      </h3>
      {assignment && (
        <Comment author="Project Manager" time={task.routing!.createdAt}>
          <p>{assignment}</p>
        </Comment>
      )}
      {task.finishedAt && (report || task.startedAt || task.error) && (
        <Comment
          author={task.assignment?.instanceName || "Specialist"}
          time={task.finishedAt}
        >
          {report && <p>{report}</p>}
          {task.error && <p className="error-text">{task.error}</p>}
          {!report && !task.error && (
            <p>
              The run finished without a specialist report. See the execution
              logs.
            </p>
          )}
          {task.changeError && <p className="subtle">{task.changeError}</p>}
          {!!task.changes.length && (
            <ul className="comment-files" aria-label="Files changed">
              {task.changes.map((file) => (
                <li key={file.path}>
                  <span>{file.kind}</span> <code>{file.path}</code>
                </li>
              ))}
            </ul>
          )}
        </Comment>
      )}
      {!assignment && !report && !task.finishedAt && (
        <p className="subtle">
          Specialist findings will appear here after execution.
        </p>
      )}
    </section>
  );
}

export function EpicDetails({
  executionMode,
  task,
  tasks,
  events,
  archived,
  conversationReadOnly,
  openTask,
  onDeleted,
  refresh,
  onError,
}: {
  executionMode: "local" | "codex";
  task: Task;
  tasks: Task[];
  events: StudioEvent[];
  archived: boolean;
  conversationReadOnly: boolean;
  openTask: (id: string) => void;
  onDeleted: () => void;
  refresh: () => void;
  onError: (error: string) => void;
}) {
  const epic = task.epic!;
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const children = tasks.filter((child) => child.epicId === task.id).reverse();
  const activity = events.filter(
    (event) =>
      event.taskId === task.id &&
      [
        "epic.assigned",
        "epic.handoff",
        "epic.blocked",
        "epic.ready",
        "epic.feedback",
        "epic.resumed",
        "epic.reopened",
        "epic.deleted",
        "task.completed",
      ].includes(event.kind),
  );
  const ownerReview = epic.phase === "awaiting_owner";
  const blocked = epic.phase === "blocked";
  const active = children.find((child) => child.id === epic.activeTaskId);
  // A stage that only needs the owner's go-ahead: approve it right here.
  const reviewable =
    active?.state === "awaiting_approval" &&
    active.approvalType === "review" &&
    !archived
      ? active
      : undefined;
  const canRetry =
    blocked &&
    !!active &&
    ["cancelled", "interrupted", "failed"].includes(active.state);
  const approveStage = async (child: Task) => {
    setBusy(true);
    try {
      await studioRequest(`/tasks/${child.id}/approve-plan`, {
        approvePlan: true,
        checkpoint: !child.assignment?.readOnly,
      });
      refresh();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const decide = async (
    action: "close" | "reopen" | "resume" | "feedback" | "delete" | "retry",
  ) => {
    setBusy(true);
    try {
      await studioRequest(`/studio/epics/${task.id}/decision`, {
        action,
        ...(action === "feedback" ? { feedback: feedback.trim() } : {}),
      });
      setFeedback("");
      if (action === "delete") onDeleted();
      refresh();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="epic-detail">
      <section className="epic-overview" aria-label="Epic overview">
        <span className="eyebrow">
          <ClipboardList size={14} /> EPIC
        </span>
        <h3>{taskStateLabel(task)}</h3>
        <p>{task.prompt}</p>
        {epic.summary && (
          <div className="epic-summary">
            <strong>Project Manager</strong>
            <p>{epic.summary}</p>
          </div>
        )}
        {epic.managerModel && (
          <span className="subtle">{epic.managerModel}</span>
        )}
        {!archived && task.state === "awaiting_approval" && (
          <CloudTaskControls task={task} onChange={refresh} onError={onError} />
        )}
        {!conversationReadOnly &&
          task.state === "completed" &&
          epic.phase === "closed" && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void decide("reopen")}
            >
              <RotateCcw size={15} /> Reopen epic
            </button>
          )}
        {!archived && (ownerReview || blocked) && (
          <form
            className="epic-review"
            onSubmit={(event) => {
              event.preventDefault();
              if (feedback.trim() && !busy) void decide("feedback");
            }}
          >
            <label htmlFor="epic-feedback">
              Feedback for the Project Manager
            </label>
            <textarea
              id="epic-feedback"
              rows={3}
              maxLength={4000}
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
            />
            <div>
              <button className="button" disabled={busy || !feedback.trim()}>
                Send feedback
              </button>
              {blocked && (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => void decide("resume")}
                >
                  Resume epic
                </button>
              )}
              {canRetry && (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  title="Run the same stage again with the same brief and specialist, without a new Project Manager review."
                  onClick={() => void decide("retry")}
                >
                  Retry this stage
                </button>
              )}
              {blocked && !conversationReadOnly && (
                <button
                  type="button"
                  className="button danger"
                  disabled={busy}
                  title="Cancel pending subtasks and remove the epic from Tasks. You can restore it from history."
                  onClick={() => void decide("delete")}
                >
                  <Trash2 size={15} /> Delete epic
                </button>
              )}
              {ownerReview && (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() => void decide("close")}
                >
                  <Check size={15} /> Approve and close epic
                </button>
              )}
            </div>
          </form>
        )}
      </section>
      <EpicConversation
        executionMode={executionMode}
        epic={task}
        readOnly={conversationReadOnly || epic.phase === "cancelled"}
        openTask={openTask}
      />
      {reviewable && (
        <section className="stage-review" aria-label="Stage ready for review">
          <h3>Ready for your review: {reviewable.title}</h3>
          <p className="subtle">
            {reviewable.assignment?.instanceName || "Specialist"} ·{" "}
            {reviewable.provider === "cloud" ? "Cloud" : "Local"} ·{" "}
            {reviewable.assignment?.readOnly
              ? "read-only"
              : "can edit files (a checkpoint is saved first)"}
          </p>
          <details>
            <summary>Brief</summary>
            <pre className="run-output">{reviewable.prompt}</pre>
          </details>
          <div className="stage-review-actions">
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void approveStage(reviewable)}
            >
              <Check size={15} /> Approve and run
            </button>
            <button
              type="button"
              className="button"
              onClick={() => openTask(reviewable.id)}
            >
              Open details
            </button>
          </div>
        </section>
      )}
      <section aria-label="Epic task board">
        <h3>
          Subtasks <span className="subtle">{children.length}</span>
        </h3>
        {epic.outline.length > 0 ? (
          <div
            className="epic-board-scroll"
            tabIndex={0}
            aria-label="Subtasks by stage and status"
          >
            <div className="epic-board">
              <div className="epic-board-head">
                {columns.map((status) => (
                  <strong key={status}>{status}</strong>
                ))}
              </div>
              {epic.outline.map((stage, index) => (
                <section key={index} aria-label={stage} className="epic-lane">
                  <h4>{stage}</h4>
                  <div className="epic-lane-columns">
                    {columns.map((status) => (
                      <div
                        key={status}
                        aria-label={status}
                        className="epic-lane-column"
                      >
                        {status === "To do" &&
                          !children.some(
                            (child) => child.epicStage === index,
                          ) && (
                            <span className="subtle">Awaiting assignment</span>
                          )}
                        {children
                          .filter(
                            (child) =>
                              child.epicStage === index &&
                              column(child) === status,
                          )
                          .map((child) => (
                            <button
                              type="button"
                              className={
                                child.id === epic.activeTaskId
                                  ? "epic-card current"
                                  : "epic-card"
                              }
                              key={child.id}
                              onClick={() => openTask(child.id)}
                            >
                              <strong>{child.title}</strong>
                              {child.reference && (
                                <code className="task-reference">
                                  {child.reference}
                                </code>
                              )}
                              <span>
                                {child.assignment?.instanceName ||
                                  "Pending assignment"}
                              </span>
                              <small>{taskStateLabel(child)}</small>
                            </button>
                          ))}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        ) : (
          <p className="subtle">
            The task board will appear once the Project Manager plans the epic.
          </p>
        )}
      </section>
      <section className="task-comments" aria-label="Epic activity">
        <h3>
          <MessageSquare size={15} /> Activity
        </h3>
        {activity.length ? (
          activity.map((event) => (
            <Comment
              key={event.id}
              author={
                [
                  "epic.feedback",
                  "epic.resumed",
                  "epic.reopened",
                  "task.completed",
                ].includes(event.kind)
                  ? "You"
                  : event.kind === "epic.handoff"
                    ? "Studio"
                    : "Project Manager"
              }
              time={event.createdAt}
            >
              <p>{event.message}</p>
            </Comment>
          ))
        ) : (
          <p className="subtle">
            Assignments, handoffs and review updates will appear here.
          </p>
        )}
      </section>
      <details className="compact-details">
        <summary>
          Coordination logs ·{" "}
          {events.filter((event) => event.taskId === task.id).length} events
        </summary>
        <pre className="run-output" aria-label="Epic coordination logs">
          {events
            .filter((event) => event.taskId === task.id)
            .map(
              (event) =>
                `[${new Date(event.createdAt).toLocaleTimeString()}] ${event.message}`,
            )
            .join("\n") || "Waiting for activity…"}
        </pre>
      </details>
    </div>
  );
}

export function EpicBackLink({
  title,
  onClick,
}: {
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="text-button epic-back-link"
      onClick={onClick}
    >
      <ArrowUpLeft size={15} /> {title}
    </button>
  );
}
