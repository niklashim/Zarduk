import { useDraft } from "./drafts.js";
import { permissionMode } from "../../../packages/shared/src/permissions.js";
import { useEffect, useState, useRef } from "react";
import { studioRequest } from "./director.js";
import {
  ArrowRight,
  AtSign,
  X,
  Check,
  Cloud,
  Code2,
  FlaskConical,
  LoaderCircle,
  ShieldCheck,
  Users,
} from "lucide-react";
import type {
  AgentDefinition,
  RoutingDecision,
  ExecutionMode,
  Task,
} from "../../../packages/shared/src/types.js";

import { completion, typedMentions, type Member } from "./mentions.js";

async function request<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    "/api" + path,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const value = await r.json();
  if (!r.ok) throw Error(value.error || `HTTP ${r.status}`);
  return value;
}
export function RoutingPanel({
  projectId,
  departmentId,
  executionMode = "auto",
  epic = false,
  specialists,
  onTask,
  onError,
}: {
  projectId: string;
  departmentId?: string;
  executionMode?: ExecutionMode;
  epic?: boolean;
  specialists: Member[];
  onTask: (task: Task) => void;
  onError: (message: string) => void;
}) {
  const [planned, setPlanned] = useState(false);
  const fieldId = epic ? "epic-goal" : "quick-task";
  const [prompt, setPrompt] = useDraft(
    `${epic ? "epic" : "task"}.${projectId}.${departmentId || "studio"}`,
  );
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const [tag, setTag] = useState<Member>();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [highlight, setHighlight] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const fragment =
    !epic && !tag && !dismissed ? completion(prompt, caret) : undefined;
  const suggestions =
    fragment?.kind === "agent"
      ? specialists
          .filter(
            (member) =>
              member.name
                .toLowerCase()
                .includes(fragment.query.trim().toLowerCase()) ||
              member.id
                .toLowerCase()
                .includes(fragment.query.trim().toLowerCase()),
          )
          .slice(0, 6)
      : [];
  const activeIndex = Math.min(highlight, suggestions.length - 1);
  const choose = (member: Member) => {
    if (!fragment) return;
    const next = prompt.slice(0, fragment.start) + prompt.slice(caret);
    setPrompt(next);
    setTag(member);
    requestAnimationFrame(() => {
      composer.current?.focus();
      composer.current?.setSelectionRange(fragment.start, fragment.start);
    });
  };
  useEffect(() => {
    requestId.current = crypto.randomUUID();
  }, [projectId, departmentId, executionMode, planned, tag]);
  return (
    <section className="panel routing-panel">
      <header className="panel-head">
        <h2>
          <ArrowRight size={18} />
          {epic ? "Epic" : "Quick task"}
        </h2>
      </header>
      <div className="routing-content">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !prompt.trim()) return;
            const typed = epic ? [] : typedMentions(prompt, specialists);
            const recipients = new Set(typed.map((match) => match.member.id));
            if (tag) recipients.add(tag.id);
            if (recipients.size > 1)
              return onError("Choose one specialist per quick task.");
            const specialistId = [...recipients][0];
            if (
              specialistId &&
              !specialists.some((member) => member.id === specialistId)
            )
              return onError(
                "The tagged specialist is unavailable. Remove the tag or change execution mode.",
              );
            const instructions = typed
              .reduceRight(
                (text, match) =>
                  text.slice(0, match.start) +
                  text.slice(match.start + match.length),
                prompt,
              )
              .trim();
            if (!instructions)
              return onError("Describe the task for the specialist.");
            if (!epic && !specialistId && /^@/.test(prompt.trim()))
              return onError(
                "Choose a matching specialist from the @ suggestions.",
              );
            setBusy(true);
            try {
              const task = await request<Task>("/studio/requests", {
                requestId: requestId.current,
                projectId,
                departmentId: departmentId || "studio",
                executionMode,
                prompt: instructions,
                specialistId,
                ...(epic
                  ? { epic: true }
                  : planned
                    ? {}
                    : { workflow: "single" }),
              });
              setPrompt("");
              setTag(undefined);
              requestId.current = crypto.randomUUID();
              onTask(task);
            } catch (e) {
              onError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label htmlFor={fieldId}>
            {epic
              ? "What should the team deliver?"
              : "What should one specialist do?"}
          </label>
          <div className="routing-input">
            {tag && (
              <div className="conversation-tags">
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove mention of ${tag.name}`}
                  onClick={() => {
                    setTag(undefined);
                    composer.current?.focus();
                  }}
                >
                  @{tag.name} <X size={12} />
                </button>
              </div>
            )}
            <textarea
              ref={composer}
              id={fieldId}
              rows={4}
              maxLength={8000}
              disabled={busy}
              placeholder={
                epic
                  ? "Describe the goal and what counts as complete."
                  : "Describe the change. Type @ to choose a specialist."
              }
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setCaret(e.target.selectionStart);
                setHighlight(0);
                setDismissed(false);
                requestId.current = crypto.randomUUID();
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyDown={(event) => {
                if (!suggestions.length || event.nativeEvent.isComposing)
                  return;
                if (["Tab", "Enter"].includes(event.key) && !event.shiftKey) {
                  event.preventDefault();
                  choose(suggestions[activeIndex]);
                } else if (
                  event.key === "ArrowDown" ||
                  event.key === "ArrowUp"
                ) {
                  event.preventDefault();
                  setHighlight(
                    (activeIndex +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      suggestions.length) %
                      suggestions.length,
                  );
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setDismissed(true);
                }
              }}
            />
            {!!suggestions.length && (
              <div
                className="conversation-suggestions"
                aria-label="Specialist mentions"
              >
                {suggestions.map((member, index) => (
                  <button
                    type="button"
                    key={member.id}
                    className={
                      index === activeIndex
                        ? "button conversation-suggestion-active"
                        : "button"
                    }
                    onClick={() => choose(member)}
                  >
                    <AtSign size={14} />
                    {member.name}
                  </button>
                ))}
              </div>
            )}
            <div className="routing-actions">
              {!epic && (
                <label data-tip="The specialist first writes a step-by-step plan for you to approve, then runs it. Without this, one specialist does and checks the work in a single approved run.">
                  <input
                    type="checkbox"
                    checked={planned}
                    disabled={busy}
                    onChange={(e) => setPlanned(e.target.checked)}
                  />{" "}
                  Review a plan first
                </label>
              )}
              <button
                className="button primary"
                disabled={busy || !prompt.trim()}
                data-tip={
                  epic
                    ? "The Project Manager splits the goal into stages and assigns specialists. You approve each stage and sign off at the end."
                    : "Send to the tagged specialist, or let the Project Manager pick one. Nothing runs until you approve it."
                }
              >
                {busy ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <ArrowRight size={15} />
                )}
                {epic ? "Start epic" : "Submit task"}
              </button>
            </div>
          </div>
        </form>
        <p className="routing-definition">
          {epic
            ? "The manager assigns stages and reviews each result before you close the epic."
            : "One specialist carries out and checks your request after approval."}
        </p>
      </div>
    </section>
  );
}

export function SpecialistPlan({ task }: { task: Task }) {
  if (!task.intake) return null;
  const labels = {
    queued: task.intake.specialistId
      ? "Waiting for tagged specialist assignment"
      : "Waiting for Project Manager",
    routing: task.intake.specialistId
      ? "Checking tagged specialist permissions…"
      : "Project Manager is assigning a specialist…",
    queued_preparation: "Assigned · waiting for local plan preparation",
    preparing: "Specialist is preparing a plan locally…",
    awaiting_review:
      task.intake.workflow === "single"
        ? "Assigned scope ready for approval"
        : "Plan ready for owner review",
    failed: "Preparation failed; no execution started",
  };
  const plan = task.intake.plan;
  return (
    <section className="specialist-plan" aria-label="Specialist execution plan">
      <h3>
        {task.intake.workflow === "single"
          ? "Single task"
          : plan
            ? "Specialist plan"
            : "Task preparation"}
      </h3>
      {!plan &&
        (["draft", "awaiting_approval"].includes(task.state) ||
          (task.state === "failed" && task.intake.phase === "failed") ||
          (task.state === "cancelled" && !task.startedAt)) && (
          <p role="status">
            {task.state === "cancelled"
              ? "Preparation cancelled"
              : task.approvalType === "manager"
                ? "Waiting for approval to route through Codex"
                : labels[task.intake.phase]}
          </p>
        )}
      <p className="subtle">
        Task {task.id} · {task.assignment?.instanceName || "Project Manager"}
      </p>
      {!plan && task.intake.preparationModel && (
        <small>Preparation model: {task.intake.preparationModel}</small>
      )}
      <QueueNotice task={task} />
      {plan && (
        <>
          <p>{plan.summary}</p>
          <ol>
            {plan.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <h4>Validation</h4>
          <ul>
            {plan.validation.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          <small>
            Prepared locally with {task.intake.preparationModel}. Proposed
            steps; files and results remain unverified until execution.
          </small>
        </>
      )}
      {task.intake.preparationUsage && (
        <p className="subtle">
          Preparation tokens: {task.intake.preparationUsage.inputTokens ?? "—"}{" "}
          in / {task.intake.preparationUsage.outputTokens ?? "—"} out
        </p>
      )}
    </section>
  );
}
export function AgentRoster({
  agents,
  tasks,
  onNew,
}: {
  agents: AgentDefinition[];
  tasks: Task[];
  onNew: (id: string) => void;
}) {
  return (
    <section className="panel specialist-panel">
      <header className="panel-head">
        <h2>
          <Users size={18} />
          Specialists
        </h2>
        <span className="subtle">{agents.length} roles</span>
      </header>
      {agents.map((agent) => {
        const current =
          tasks.find(
            (t) =>
              (t.agentInstanceId || t.agentId) === agent.id &&
              ["running", "validating"].includes(t.state),
          ) || tasks.find((t) => (t.agentInstanceId || t.agentId) === agent.id);
        const status =
          agent.enabled === false && !current?.startedAt
            ? "disabled"
            : agent.enabled === false &&
                !["connecting", "running", "validating"].includes(
                  current?.state || "",
                )
              ? "disabled"
              : current?.state || "idle";
        return (
          <article key={agent.id} className="agent specialist">
            <span className="agent-icon">
              {agent.readOnly ? (
                <FlaskConical size={19} />
              ) : (
                <Code2 size={19} />
              )}
            </span>
            <div>
              <button
                className="text-button specialist-name"
                disabled={agent.enabled === false}
                onClick={() => onNew(agent.id)}
              >
                {agent.id}
              </button>
              <p title={agent.description}>{agent.description}</p>
              <small>
                {current
                  ? `${current.provider.toUpperCase()} · ${current.model}`
                  : "Provider assigned per task"}{" "}
                · {agent.readOnly ? "read only" : "bounded edits"}
              </small>
              <small title={agent.source}>
                {agent.discovered
                  ? "From project AGENTS.md + TOML"
                  : "Built-in fallback; no specialist file"}
              </small>
            </div>
            <span className={`badge ${status}`}>
              {status.replaceAll("_", " ")}
            </span>
          </article>
        );
      })}
      <div className="panel-note">
        <ShieldCheck size={14} />
        One editor at a time. Role never determines provider.
      </div>
    </section>
  );
}
export function ApprovalRequest({
  task,
  workspaceName,
  onChange,
  onError,
}: {
  task: Task;
  workspaceName: string;
  onChange: () => void;
  onError: (error: string) => void;
}) {
  const managerRouting = task.approvalType === "manager";
  const cloud =
    managerRouting ||
    task.approvalType === "cloud" ||
    task.provider === "cloud";
  return (
    <section className="approval-request" aria-label="Pending approval request">
      <span className="eyebrow">
        <ShieldCheck size={13} /> OWNER APPROVAL
      </span>
      <h3>
        {managerRouting && task.epic
          ? "Codex epic review approval"
          : managerRouting
            ? "Codex routing approval"
            : cloud
              ? "Cloud execution approval"
              : task.approvalType === "review"
                ? task.intake?.workflow === "single"
                  ? "Task scope approval"
                  : "Specialist plan approval"
                : "Workspace edit approval"}
      </h3>
      <strong>{task.title}</strong>
      <p>
        {managerRouting && task.epic
          ? "The Project Manager is waiting for approval to review this epic through Codex."
          : managerRouting
            ? "Approve sending this request and the room’s agent profiles to Codex so the Project Manager can choose a specialist."
            : task.routing?.reason ||
              (cloud
                ? "This task requests hosted inference. Review its scope before approving execution or preparing a manual handoff."
                : "This task requires approval for risky local changes and a successful Git checkpoint before editing.")}
      </p>
      <div className="approval-scope">
        <span className={`badge ${managerRouting ? "cloud" : task.provider}`}>
          {managerRouting ? "CLOUD ROUTING" : task.provider.toUpperCase()}
        </span>
        <span>{workspaceName}</span>
        <span>
          {managerRouting
            ? "Routing only"
            : task.assignment
              ? task.assignment.readOnly
                ? "Read-only scope"
                : {
                    commands: "Read + run commands (checkpointed)",
                    edit: "Project tools · files, terminal, internet",
                    "edit-restricted": "Workspace edits",
                    read: "Read-only scope",
                  }[permissionMode(task.assignment.permissions)]
              : "Review workspace scope"}
        </span>
      </div>
      <h4>Requested scope</h4>
      <pre className="inspector-prompt">
        {task.intake?.originalPrompt || task.prompt}
      </pre>
      <CloudTaskControls
        task={task}
        compact
        onChange={onChange}
        onError={onError}
      />
    </section>
  );
}
export function CloudTaskControls({
  task,
  compact = false,
  onChange,
  onError,
}: {
  task: Task;
  compact?: boolean;
  onChange: () => void;
  onError: (error: string) => void;
}) {
  const [codex, setCodex] = useState<{
    enabled?: boolean;
    adapter?: string;
    subscriptionModel?: string;
    error?: string;
    host?: { executionAvailable?: boolean };
  }>();
  useEffect(() => {
    if (task.provider === "cloud" || task.approvalType === "manager")
      void request<{
        enabled?: boolean;
        adapter?: string;
        subscriptionModel?: string;
        error?: string;
        host?: { executionAvailable?: boolean };
      }>("/codex")
        .then(setCodex)
        .catch(() => setCodex(undefined));
  }, [task.id, task.provider, task.approvalType]);
  const executable =
    codex?.enabled &&
    codex.host?.executionAvailable &&
    (task.assignment?.readOnly === true || codex?.adapter === "opencode");
  const manualPending =
    task.state === "blocked" &&
    task.approvalDecision === "approved_handoff" &&
    !!task.handoff;
  const canApprove = task.state === "awaiting_approval" || manualPending;
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body: unknown) => {
    setBusy(true);
    try {
      await request(path, body);
      onChange();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (task.state === "awaiting_approval" && task.approvalType === "manager") {
    const model = codex?.subscriptionModel;
    return (
      <div className="cloud-controls">
        <p>
          {task.epic
            ? "This review sends the epic request, saved room agent profiles, and any specialist reports and feedback to Codex. Each newly assigned subtask needs its own execution approval."
            : "Routing sends this request and saved room agent profiles to Codex. Specialist execution needs its own approval."}
        </p>
        <button
          className="button primary"
          disabled={busy || !executable || !model}
          onClick={() =>
            void act(`/tasks/${task.id}/approve-manager`, {
              model,
              approveManagerCodex: true,
              ...(task.epic ? { reviewTurn: task.epic.reviewTurn } : {}),
            })
          }
        >
          Approve Codex routing{model && ` · ${model}`}
        </button>
        {codex && (!executable || !model) && (
          <p>Connect and enable Codex in Connectors to approve routing.</p>
        )}
        <button
          className="button danger"
          disabled={busy}
          onClick={() => void act(`/tasks/${task.id}/reject`, { reject: true })}
        >
          {task.epic ? "Decline this review" : "Reject routing"}
        </button>
      </div>
    );
  }
  if (
    task.intake &&
    (task.state === "draft" ||
      (task.state === "failed" &&
        !task.intake.plan &&
        !(task.intake.workflow === "single" && task.startedAt)))
  )
    return null;
  if (
    task.provider === "local" &&
    task.state !== "awaiting_approval" &&
    task.state !== "failed" &&
    !task.routing &&
    !task.checkpointRef
  )
    return null;
  return (
    <div className="cloud-controls">
      {task.state === "awaiting_approval" && task.approvalType === "review" && (
        <button
          className="button primary"
          disabled={busy}
          onClick={() =>
            void act(`/tasks/${task.id}/approve-plan`, {
              approvePlan: true,
              checkpoint: !task.assignment?.readOnly,
            })
          }
        >
          {task.intake?.workflow === "single"
            ? task.assignment?.readOnly
              ? "Approve & run locally"
              : "Approve, checkpoint & run locally"
            : task.assignment?.readOnly
              ? "Approve plan & run locally"
              : "Approve plan, checkpoint & run locally"}
        </button>
      )}
      {task.state === "awaiting_approval" && task.approvalType === "risk" && (
        <>
          {!compact && (
            <p>
              Owner approval required for this immutable local scope. A
              checkpoint must succeed before editing.
            </p>
          )}
          <button
            className="button primary"
            disabled={busy}
            onClick={() =>
              void act(`/tasks/${task.id}/approve-risk`, {
                approveRiskyEdits: true,
                checkpoint: true,
              })
            }
          >
            Approve risky edits & checkpoint
          </button>
        </>
      )}
      {task.state === "awaiting_approval" && (
        <button
          className="button danger"
          disabled={busy}
          onClick={() => void act(`/tasks/${task.id}/reject`, { reject: true })}
        >
          Reject proposed work
        </button>
      )}
      {task.routing && !compact && (
        <p>
          <b>
            {task.provider.toUpperCase()} → {task.agentId}
          </b>
          <br />
          {task.routing.reason}
        </p>
      )}
      {task.checkpointRef && (
        <p className="checkpoint-ref">
          <Check size={14} />
          Pre-run checkpoint: <code>{task.checkpointRef}</code>
        </p>
      )}
      {task.provider === "cloud" && (
        <>
          <p>
            <ShieldCheck size={14} />
            {task.approvalDecision === "approved_execution"
              ? `Hosted ${task.assignment?.readOnly === false ? "workspace editing" : "read-only execution"} approved.`
              : manualPending
                ? "A Terminal command was prepared; this task has not run. Approve actual execution below after connecting OpenCode."
                : executable
                  ? "Approval starts hosted inference through the configured executor. Token quota is not reported."
                  : "Connect your ChatGPT subscription in Connectors to run this task. Execution still requires your approval."}
          </p>
          {canApprove && executable && (
            <button
              className="button primary"
              disabled={busy}
              onClick={() =>
                void act(`/tasks/${task.id}/approve-execution`, {
                  approveCloudExecution: true,
                  ...(codex?.adapter === "opencode" &&
                  task.assignment?.readOnly === false
                    ? { checkpoint: true }
                    : {}),
                })
              }
            >
              {task.assignment?.readOnly === false
                ? task.assignment?.permissions.tools === "project"
                  ? "Approve Codex project tools & checkpoint"
                  : "Approve Codex edits & checkpoint"
                : "Approve & run Codex (read-only)"}
            </button>
          )}
          {!task.epicId && (
            <details className="compact-details">
              <summary>Manual Terminal handoff instead</summary>
              {task.state === "awaiting_approval" && (
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void act(`/tasks/${task.id}/approve`, {
                      approveCloudHandoff: true,
                    })
                  }
                >
                  Approve & prepare Codex handoff
                </button>
              )}
            </details>
          )}
          {task.handoff && <pre className="run-output">{task.handoff}</pre>}
        </>
      )}
      {!task.epicId && task.provider === "local" && task.state === "failed" && (
        <button
          className="button"
          disabled={busy}
          onClick={() => void act(`/tasks/${task.id}/escalate`, {})}
        >
          <Cloud size={15} />
          Propose cloud escalation (approval required)
        </button>
      )}
    </div>
  );
}

/**
 * Why a task is waiting, with a one-click fix when other loaded models are
 * using the local memory budget (Zarduk never unloads them on its own).
 */
export function QueueNotice({ task }: { task: Task }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  if (!task.queueReason || task.state !== "queued") return null;
  const memory = task.queueReason.startsWith("Waiting for local model memory");
  return (
    <div className="queue-notice" role="status">
      <p>{task.queueReason}</p>
      {memory && (
        <button
          type="button"
          className="button small"
          disabled={busy}
          data-tip="Ask Ollama to unload every model this task doesn't use. Other apps using those models will load them again when needed."
          onClick={async () => {
            setBusy(true);
            try {
              const { unloaded } = await studioRequest<{ unloaded: string[] }>(
                `/tasks/${task.id}/unload-other-models`,
                { confirm: true },
              );
              setNote(
                unloaded.length
                  ? `Unloaded ${unloaded.join(", ")}. The task starts shortly.`
                  : "No other models were loaded.",
              );
            } catch (e) {
              setNote((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Unloading…" : "Unload other models"}
        </button>
      )}
      {note && <p className="subtle">{note}</p>}
    </div>
  );
}
