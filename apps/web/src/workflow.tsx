import { useEffect, useState, useRef } from "react";
import {
  ArrowRight,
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
  onTask,
  onError,
}: {
  projectId: string;
  departmentId?: string;
  executionMode?: ExecutionMode;
  agents: AgentDefinition[];
  onTask: (task: Task) => void;
  onError: (message: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  useEffect(() => {
    requestId.current = crypto.randomUUID();
  }, [projectId, departmentId, executionMode]);
  return (
    <section className="panel routing-panel">
      <header className="panel-head">
        <h2>
          <ArrowRight size={18} />
          New task
        </h2>
      </header>
      <div className="routing-content">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !prompt.trim()) return;
            setBusy(true);
            try {
              const task = await request<Task>("/studio/requests", {
                requestId: requestId.current,
                projectId,
                departmentId: departmentId || "studio",
                executionMode,
                prompt: prompt.trim(),
                epic: true,
              });
              setPrompt("");
              requestId.current = crypto.randomUUID();
              onTask(task);
            } catch (e) {
              onError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label htmlFor="routing-task">What should the team work on?</label>
          <div className="routing-input">
            <textarea
              id="routing-task"
              rows={4}
              maxLength={8000}
              disabled={busy}
              placeholder="Describe the work. Your team will prepare a plan for approval."
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                requestId.current = crypto.randomUUID();
              }}
            />
            <button
              className="button primary"
              disabled={busy || !prompt.trim()}
            >
              {busy ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <ArrowRight size={15} />
              )}
              Submit task
            </button>
          </div>
        </form>
        <p className="routing-definition">
          Starts an epic in Tasks. The manager plans and assigns subtasks, then
          reviews each result. You approve execution and close the epic.
        </p>
      </div>
    </section>
  );
}

export function SpecialistPlan({ task }: { task: Task }) {
  if (!task.intake) return null;
  const labels = {
    queued: "Waiting for Project Manager",
    routing: "Project Manager is assigning a specialist…",
    queued_preparation: "Assigned · waiting for local plan preparation",
    preparing: "Specialist is preparing a plan locally…",
    awaiting_review: "Plan ready for owner review",
    failed: "Preparation failed; no execution started",
  };
  const plan = task.intake.plan;
  return (
    <section className="specialist-plan" aria-label="Specialist execution plan">
      <h3>{plan ? "Specialist plan" : "Task preparation"}</h3>
      {!plan && (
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
      {task.queueReason && (
        <p className="subtle" role="status">
          {task.queueReason}
        </p>
      )}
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
                ? "Specialist plan approval"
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
                : task.assignment.permissions.tools === "project"
                  ? "Project tools · files, terminal, internet"
                  : "Workspace edits"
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
            : "Routing sends this request and saved room agent profiles to Codex. The specialist plan needs its own approval."}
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
    (task.state === "draft" || (task.state === "failed" && !task.intake.plan))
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
          {task.assignment?.readOnly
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
