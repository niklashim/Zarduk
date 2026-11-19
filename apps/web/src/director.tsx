import { useState, useEffect } from "react";
import { ClipboardList, LoaderCircle, ShieldCheck } from "lucide-react";
import type {
  AgentDefinition,
  Health,
  PlanItem,
  StudioPlan,
  Task,
} from "../../../packages/shared/src/types.js";
export async function studioRequest<T>(
  path: string,
  body?: unknown,
): Promise<T> {
  const r = await fetch(
    "/api" + path,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await r.json();
  if (!r.ok) throw Error(data.error || `HTTP ${r.status}`);
  return data;
}
export function DirectorPlanner({
  projectId,
  departmentId,
  plans,
  agents,
  tasks,
  onChanged,
  onTask,
  onError,
}: {
  projectId: string;
  departmentId?: string;
  plans: StudioPlan[];
  agents: AgentDefinition[];
  tasks: Task[];
  onChanged: () => void;
  onTask: (id: string) => void;
  onError: (message: string) => void;
}) {
  const [request, setRequest] = useState(""),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<StudioPlan>(),
    [consent, setConsent] = useState(false),
    [risk, setRisk] = useState(false);
  useEffect(() => {
    setDraft(undefined);
    setRequest("");
    setConsent(false);
    setRisk(false);
  }, [projectId, departmentId]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const edit = (i: number, patch: Partial<PlanItem>) =>
    setDraft((old) =>
      old
        ? {
            ...old,
            items: old.items.map((item, j) =>
              j === i ? { ...item, ...patch } : item,
            ),
          }
        : old,
    );
  const available = plans.filter(
    (p) =>
      p.projectId === projectId &&
      (p.departmentId || "game") === (departmentId || "game"),
  );
  return (
    <section className="panel director-planner" id="director-plan">
      <header className="panel-head">
        <h2>
          <ClipboardList size={18} />
          Project Manager · plans & task board
        </h2>
        <span className="subtle">Local planning · reviewed activation</span>
      </header>
      <div className="director-content">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              setDraft(
                await studioRequest<StudioPlan>("/plans", {
                  projectId,
                  departmentId,
                  request,
                }),
              );
            });
          }}
        >
          <label htmlFor="manager-request">
            What should the Dev team build?
          </label>
          <div className="director-input">
            <textarea
              id="manager-request"
              rows={2}
              maxLength={8000}
              required
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              placeholder="Describe a feature. The manager will propose bounded tasks, specialists, dependencies and providers."
            />
            <button
              className="button primary"
              disabled={busy || !request.trim()}
            >
              {busy ? (
                <LoaderCircle size={14} className="spin" />
              ) : (
                <ClipboardList size={15} />
              )}
              Create a plan
            </button>
          </div>
        </form>
        <p className="routing-definition">
          Planning never starts execution. Review the proposed scope; cloud and
          risky work keep their approval gates.
        </p>
        {draft?.projectId === projectId && (
          <div className="plan-editor">
            <div className="plan-editor-title">
              <h3>Review {draft.items.length} proposed tasks</h3>
              <span className="badge draft">Draft</span>
            </div>
            {draft.items.map((item, i) => (
              <article key={i} className="plan-item">
                <span className="plan-number">{i + 1}</span>
                <div>
                  <label>
                    Task {i + 1} title
                    <input
                      value={item.title}
                      maxLength={160}
                      onChange={(e) => edit(i, { title: e.target.value })}
                    />
                  </label>
                  <label>
                    Task {i + 1} instructions
                    <textarea
                      rows={2}
                      value={item.prompt}
                      onChange={(e) => edit(i, { prompt: e.target.value })}
                    />
                  </label>
                  <div className="plan-fields">
                    <label>
                      Dev
                      <select
                        value={item.agentId}
                        onChange={(e) => edit(i, { agentId: e.target.value })}
                      >
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name || a.id} · {a.departmentId || "game"} ·
                            workspace {a.workspaceId || projectId} · {a.id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Provider
                      <select
                        value={item.provider}
                        onChange={(e) =>
                          edit(i, {
                            provider: e.target.value as "local" | "cloud",
                          })
                        }
                      >
                        <option value="local">LOCAL</option>
                        <option value="cloud">CLOUD · approval required</option>
                      </select>
                    </label>
                    <label>
                      Tool
                      <select
                        value={item.executionTool}
                        onChange={(e) =>
                          edit(i, {
                            executionTool: e.target
                              .value as PlanItem["executionTool"],
                          })
                        }
                      >
                        <option value="opencode">OpenCode</option>
                        <option value="ollama">Ollama analysis</option>
                        <option value="codex">Codex · approval required</option>
                      </select>
                    </label>
                    <label>
                      Priority
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={item.priority}
                        onChange={(e) =>
                          edit(i, { priority: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label>
                      Dependencies (task #)
                      <input
                        value={item.dependencies.map((d) => d + 1).join(",")}
                        placeholder="e.g. 1,2"
                        onChange={(e) =>
                          edit(i, {
                            dependencies: e.target.value
                              .split(",")
                              .filter((n) => n.trim())
                              .map((n) => Number(n) - 1),
                          })
                        }
                      />
                    </label>
                    <label>
                      Risk
                      <select
                        value={item.risk}
                        onChange={(e) =>
                          edit(i, { risk: e.target.value as "low" | "high" })
                        }
                      >
                        <option value="low">Low</option>
                        <option value="high">High · approval</option>
                      </select>
                    </label>
                  </div>
                  <p>{item.reason}</p>
                </div>
              </article>
            ))}
            <div className="plan-consents">
              <label>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                I approve the reviewed local task scope in this workspace
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={risk}
                  onChange={(e) => setRisk(e.target.checked)}
                />
                I also approve risky edits with pre-run Git checkpoints
              </label>
            </div>
            <div className="plan-buttons">
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    setDraft(
                      await studioRequest<StudioPlan>(
                        `/plans/${draft.id}/edit`,
                        { items: draft.items },
                      ),
                    );
                  })
                }
              >
                Save draft
              </button>
              <button
                className="button primary"
                disabled={busy || !consent}
                onClick={() =>
                  void act(async () => {
                    await studioRequest(`/plans/${draft.id}/edit`, {
                      items: draft.items,
                    });
                    await studioRequest(`/plans/${draft.id}/activate`, {
                      approveLocalEdits: true,
                      approveRiskyEdits: risk,
                      validateAfter: false,
                    });
                    setDraft(undefined);
                    setConsent(false);
                    setRisk(false);
                  })
                }
              >
                <ShieldCheck size={15} />
                Activate reviewed plan
              </button>
              <button
                className="text-button"
                onClick={() => setDraft(undefined)}
              >
                Close editor
              </button>
            </div>
          </div>
        )}
        {available.length > 0 && (
          <div className="saved-plans">
            {available.slice(0, 8).map((plan) => (
              <article key={plan.id}>
                <div>
                  <strong>{plan.request.slice(0, 100)}</strong>
                  <span className={`badge ${plan.state}`}>{plan.state}</span>
                </div>
                {plan.state === "draft" ? (
                  <button
                    className="text-button"
                    onClick={() => setDraft(structuredClone(plan))}
                  >
                    Review draft · {plan.items.length} tasks
                  </button>
                ) : (
                  <div className="plan-task-links">
                    {plan.taskIds.map((id, i) => (
                      <button
                        className="text-button"
                        key={id}
                        onClick={() => onTask(id)}
                      >
                        {i + 1}.{" "}
                        {tasks.find((t) => t.id === id)?.title ||
                          id.slice(0, 8)}{" "}
                        <span
                          className={`badge ${tasks.find((t) => t.id === id)?.state}`}
                        >
                          {tasks.find((t) => t.id === id)?.state || "unknown"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
export function DevModelSettings({
  projectId,
  agents,
  health,
  onChanged,
  onError,
}: {
  projectId: string;
  agents: AgentDefinition[];
  health?: Health;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [saving, setSaving] = useState<string>();
  return (
    <section className="panel dev-model-settings">
      <header className="panel-head">
        <h2>Dev model preferences</h2>
        <span className="subtle">Installed Ollama models only</span>
      </header>
      <div className="detail-content">
        <p>
          A role is independent of its model and execution tool. Changing a
          preference affects future tasks; queued runs keep their reviewed
          model.
        </p>
        {agents.map((a) => (
          <label key={a.id} className="dev-model-row">
            <span>
              <strong>{a.name || a.id}</strong>
              <small>
                {a.id} ·{" "}
                {a.projectAgentIds?.join(", ") ||
                  "built-in project configuration"}
              </small>
            </span>
            <select
              aria-label={`${a.id} preferred model`}
              value={a.preferredModel || ""}
              disabled={saving === a.id}
              onChange={(e) => {
                setSaving(a.id);
                void studioRequest(`/agents/${projectId}/${a.id}/model`, {
                  model: e.target.value || null,
                })
                  .then(onChanged)
                  .catch((e) => onError(e.message))
                  .finally(() => setSaving(undefined));
              }}
            >
              <option value="">Use studio default</option>
              {health?.ollama.models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              {a.preferredModel &&
                !health?.ollama.models.includes(a.preferredModel) && (
                  <option value={a.preferredModel}>
                    {a.preferredModel} · unavailable
                  </option>
                )}
            </select>
          </label>
        ))}
        <p className="capability-note">
          External image generation: unavailable. Audio generation: unavailable.
          Art and Audio Devs can work on code, shaders and asset integration
          through configured tools.
        </p>
      </div>
    </section>
  );
}
