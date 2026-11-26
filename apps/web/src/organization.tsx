import { useEffect, useState, useRef } from "react";
import {
  BookOpen,
  Boxes,
  Download,
  GripVertical,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  Organization,
  AgentInstance,
  AgentTemplate,
} from "../../../packages/shared/src/organization.js";
import {
  departmentOf,
  instanceOf,
  skillIssues,
} from "../../../packages/shared/src/context.js";
import type { Snapshot, Health } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";
import "./organization.css";
import { AgentInstructions } from "./instructions.js";
import { TemplateDrawer } from "./template-drawer.js";
import { AgencyBulkImport } from "./agency-import.js";
import {
  agentRoleLabel,
  currentLibraryTemplates,
} from "../../../packages/shared/src/agency.js";
import {
  permissionMode,
  permissionModeLabels,
  permissionsForMode,
  type PermissionMode,
} from "../../../packages/shared/src/permissions.js";

/** Help text for each access level; honest about what shell can do. */
const accessHelp: Record<PermissionMode, string> = {
  read: "Reads and searches files. Cannot run commands or change anything.",
  commands:
    "Reads files and runs commands such as tests, builds and linters, with no file-editing tools. Commands can still change files, so every run saves a checkpoint first and can be reverted.",
  edit: "Reads, edits and creates files and runs commands. Every run saves a checkpoint first and can be reverted.",
  "edit-restricted":
    "Older setting: edits files but cannot run commands. Choose another level to change it.",
};
type Props = {
  preferredProvider: "local" | "cloud";
  snapshot: Snapshot;
  departmentId: string;
  health?: Health;
  onChanged: () => void;
  onError: (s: string) => void;
  onTask: (id: string) => void;
  onClose?: () => void;
  initialInstanceId?: string;
  guided?: boolean;
  onGuidedAdd?: (roomId: string) => void;
  initialTab?: "team" | "templates";
};
export function GlobalStudioOverview({
  snapshot,
  onTask,
}: {
  snapshot: Snapshot;
  onTask: (id: string) => void;
}) {
  const org = snapshot.organization,
    active = snapshot.tasks.filter((t) =>
      ["connecting", "running", "validating"].includes(t.state),
    ),
    queued = snapshot.tasks.filter((t) =>
      ["queued", "waiting_dependency"].includes(t.state),
    );
  return (
    <section className="org-global" aria-label="Global task overview">
      <div>
        <span className="eyebrow">SHARED STUDIO INFRASTRUCTURE</span>
        <strong>
          {active.length} active · {queued.length} queued across{" "}
          {org?.departments.filter((d) => !d.disabled).length || 1} rooms
        </strong>
        <small>Shared local models · cloud approval required</small>
      </div>
      <div className="org-background-tasks">
        {[...active, ...queued].slice(0, 4).map((t) => (
          <button
            className="text-button"
            key={t.id}
            onClick={() => onTask(t.id)}
          >
            <span className={`badge ${t.state}`}>
              {t.state.replaceAll("_", " ")}
            </span>{" "}
            {org?.departments.find((d) => d.id === departmentOf(t))?.name ||
              departmentOf(t)}{" "}
            · {t.assignment?.instanceName || instanceOf(t)} · {t.title}
          </button>
        ))}
      </div>
    </section>
  );
}
export function OrganizationWorkbench({
  preferredProvider,
  snapshot,
  departmentId,
  health,
  onChanged,
  onError,
  onTask,
  onClose,
  guided,
  onGuidedAdd,
  initialInstanceId,
  initialTab = "team",
}: Props) {
  const org = snapshot.organization!;
  const panel = useRef<HTMLElement>(null),
    closeCallback = useRef(onClose);
  closeCallback.current = onClose;
  const modal = !!onClose;
  useEffect(() => {
    if (!modal) return;
    const prior = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("button")?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeCallback.current?.();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(
        panel.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]',
        ) || [],
      ).filter((e) => e.getClientRects().length > 0);
      const first = controls[0],
        last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      prior?.focus();
    };
  }, [modal]);
  const [localError, setLocalError] = useState("");
  const agentHeading = useRef<HTMLHeadingElement>(null);
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<string>(initialTab),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState<string>(),
    [editing, setEditing] = useState<AgentInstance>(),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [issues, setIssues] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState(
      () => currentLibraryTemplates(org.templates, org.instances)[0]?.id || "",
    ),
    [newName, setNewName] = useState(""),
    [roomName, setRoomName] = useState(""),
    [roomProject, setRoomProject] = useState(
      snapshot.projects[0]?.id || "workspace",
    );
  const [presetName, setPresetName] = useState(""),
    [catalog, setCatalog] = useState<{
      revision: string;
      profiles: { path: string; category: string; label: string }[];
    }>(),
    [agencyQuery, setAgencyQuery] = useState(""),
    [preview, setPreview] = useState<{
      template: AgentTemplate;
      warnings: string[];
    }>();
  const [configText, setConfigText] = useState(""),
    [configPreview, setConfigPreview] = useState<{
      counts: Record<string, number>;
      warnings: string[];
    }>(),
    [resource, setResource] = useState<any>(),
    [usage, setUsage] = useState<any>();
  const chosen = org.instances.find((a) => a.id === selected),
    room = org.departments.find((d) => d.id === departmentId);
  useEffect(() => {
    setSelected(initialInstanceId);
    setEditing(undefined);
    setIssues([]);
  }, [departmentId, initialInstanceId]);
  useEffect(() => {
    setEditing(chosen ? structuredClone(chosen) : undefined);
    setConsent(false);
    setIssues([]);
  }, [chosen?.id, chosen?.updatedAt]);
  useEffect(() => {
    agentHeading.current?.focus();
  }, [editing?.id]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setLocalError("");
    try {
      await fn();
      onChanged();
    } catch (e) {
      setLocalError((e as Error).message);
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const assign = async (a: AgentInstance, ids: string[]) =>
    act(async () => {
      const r = await studioRequest<{ issues: string[] }>(
        `/org/instances/${a.id}/skills`,
        { skillIds: ids, includeDependencies: true },
      );
      setIssues(r.issues);
      setSelected(a.id);
    });
  const members = org.instances.filter(
    (a) => a.departmentId === departmentId && !a.removedAt,
  );
  const templateCatalog = currentLibraryTemplates(org.templates, org.instances);
  const source = editing
    ? org.templates.find((t) => t.id === editing.templateId)
    : undefined;
  const query = search.toLowerCase();
  const compatibility = editing ? skillIssues(editing, org.skills) : issues;
  return (
    <section
      ref={panel}
      className={`org-workbench panel ${onClose ? "org-overlay" : ""}`}
      {...(onClose
        ? {
            role: "dialog",
            "aria-label": "Studio team and skill library",
            "aria-modal": true,
          }
        : {})}
    >
      <header className="panel-head">
        <h2>
          <Boxes size={18} />
          {room?.name} · team & skills
        </h2>
        {onClose && (
          <button
            className="icon-button"
            aria-label="Close skill library"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        )}
      </header>
      {localError && (
        <p role="alert" className="error-text org-local-error">
          {localError}
        </p>
      )}
      <nav className="org-tabs" aria-label="Team library tabs">
        {[
          [
            "team",
            "Team & skills",
            "Agents in this room: their model, access level, instructions and skills.",
          ],
          [
            "templates",
            "Template library",
            "Every agent profile you can add, with size tags for local or cloud models.",
          ],
          [
            "global",
            "Global queue & usage",
            "What's running or waiting across all rooms, and token usage per agent.",
          ],
          [
            "config",
            "Rooms & configuration",
            "Create rooms, link them to project folders, and import or export a studio setup.",
          ],
        ].map(([id, label, tip]) => (
          <button
            className={`button ${tab === id ? "primary" : ""}`}
            key={id}
            data-tip={tip}
            onClick={() => {
              setTab(id);
              if (id === "global") {
                void studioRequest("/org/scheduler")
                  .then(setResource)
                  .catch((e) => onError(e.message));
                void studioRequest("/org/usage")
                  .then(setUsage)
                  .catch((e) => onError(e.message));
              }
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "team" && (
        <div className="org-team-layout">
          <div className="org-team-column">
            <details
              className="compact-details org-roster"
              open={!chosen}
              key={chosen?.id || "roster"}
            >
              <summary>
                Team · {members.length} agents{chosen ? " · switch agent" : ""}
              </summary>
              <div className="org-member-grid">
                {members.map((a) => {
                  const t = org.templates.find((t) => t.id === a.templateId),
                    task =
                      snapshot.tasks.find(
                        (t) =>
                          instanceOf(t) === a.id &&
                          ["connecting", "running", "validating"].includes(
                            t.state,
                          ),
                      ) || snapshot.tasks.find((t) => instanceOf(t) === a.id);
                  return (
                    <article
                      className={`org-member ${selected === a.id ? "selected" : ""}`}
                      key={a.id}
                      data-agent-instance={a.id}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "copy";
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const id = e.dataTransfer.getData(
                          "application/x-studio-skill",
                        );
                        if (org.skills.some((s) => s.id === id))
                          void assign(a, [...a.skillIds, id]);
                      }}
                    >
                      <button
                        className="text-button org-member-name"
                        onClick={() => setSelected(a.id)}
                      >
                        {a.name}
                      </button>
                      <span
                        className={`badge ${!a.enabled ? "blocked" : task?.state || "idle"}`}
                      >
                        {!a.enabled ? "disabled" : task?.state || "idle"}
                      </span>
                      <p>{t?.specialty}</p>
                      <small>
                        {t ? `${agentRoleLabel(t)} · ` : ""}
                        {
                          permissionModeLabels[permissionMode(a.permissions)]
                        } · {a.executionTool}
                      </small>
                      <div className="org-skill-chips">
                        {a.skillIds.map((id) => (
                          <span key={id}>
                            {org.skills.find((s) => s.id === id)?.name || id}
                          </span>
                        ))}
                        {!a.skillIds.length && <span>No skills assigned</span>}
                      </div>
                      <button
                        className="button small"
                        onClick={() => setSelected(a.id)}
                        aria-label={`Configure ${a.name}`}
                      >
                        Configure agent
                      </button>
                    </article>
                  );
                })}
              </div>
            </details>
            <details
              className="compact-details org-add-agent"
              open={creating}
              onToggle={(e) => setCreating(e.currentTarget.open)}
            >
              <summary>Add an agent</summary>
              <form
                className="org-create"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    const r = await studioRequest<{ instance: AgentInstance }>(
                      "/org/instances",
                      {
                        departmentId,
                        templateId,
                        name: newName,
                        preferredProvider,
                      },
                    );
                    setSelected(r.instance.id);
                    setNewName("");
                    setCreating(false);
                  });
                }}
              >
                <h3>
                  <Plus size={16} />
                  Create an instance
                </h3>
                <label>
                  Template
                  <select
                    aria-label="New instance template"
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                  >
                    {templateCatalog.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} · {t.version.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Display name
                  <input
                    required
                    maxLength={100}
                    aria-label="New instance name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <button className="button primary" disabled={busy}>
                  Create agent
                </button>
              </form>
            </details>
            {editing && (
              <section
                className="org-agent-editor"
                aria-label="Agent instance configuration"
              >
                <h3 ref={agentHeading} tabIndex={-1}>
                  {editing.name} · configuration
                </h3>
                <p className="subtle">{source?.specialty}</p>
                <AgentInstructions
                  key={editing.id}
                  instanceId={editing.id}
                  onChanged={onChanged}
                />
                <details className="compact-details">
                  <summary>Model, tools & workspace</summary>
                  <p className="subtle">
                    <code>{editing.id}</code> · {source?.name} ·{" "}
                    {source?.version}
                  </p>
                  <div className="org-form-grid">
                    <label>
                      Display name
                      <input
                        value={editing.name}
                        onChange={(e) =>
                          setEditing({ ...editing, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Department
                      <select
                        value={editing.departmentId}
                        onChange={(e) => {
                          const d = org.departments.find(
                            (d) => d.id === e.target.value,
                          )!;
                          setEditing({
                            ...editing,
                            departmentId: d.id,
                            permissions: {
                              ...editing.permissions,
                              ...permissionsForMode("read"),
                              projectIds: [d.projectId],
                            },
                          });
                        }}
                      >
                        {org.departments
                          .filter((d) => !d.disabled)
                          .map((d) => (
                            <option value={d.id} key={d.id}>
                              {d.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label data-tip="This agent's own Ollama model. 'Studio default' follows the specialist model chosen in Settings & Connectors → Local LLM.">
                      Preferred local model
                      <select
                        aria-label="Instance preferred model"
                        value={editing.preferredModel || ""}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            preferredModel: e.target.value || null,
                          })
                        }
                      >
                        <option value="">Studio default</option>
                        {health?.ollama.models.map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                    <label data-tip="How this agent runs: opencode (tools in the Docker worker, the usual choice), ollama (direct read-only analysis, no tools; works with very small models) or codex (cloud, needs approval).">
                      Execution tool
                      <select
                        aria-label="Instance execution tool"
                        value={editing.executionTool}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            executionTool: e.target
                              .value as AgentInstance["executionTool"],
                          })
                        }
                      >
                        {["ollama", "opencode", "codex"].map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <fieldset className="org-access">
                    <legend>What this agent can do</legend>
                    {(
                      [
                        "read",
                        "commands",
                        "edit",
                        ...(permissionMode(editing.permissions) ===
                        "edit-restricted"
                          ? (["edit-restricted"] as const)
                          : []),
                      ] as PermissionMode[]
                    ).map((mode) => (
                      <label className="org-check" key={mode}>
                        <input
                          type="radio"
                          name={`access-${editing.id}`}
                          value={mode}
                          checked={permissionMode(editing.permissions) === mode}
                          onChange={() =>
                            setEditing({
                              ...editing,
                              permissions: {
                                ...editing.permissions,
                                ...permissionsForMode(mode),
                              },
                            })
                          }
                        />
                        <span>
                          <strong>{permissionModeLabels[mode]}</strong>
                          <br />
                          <small>{accessHelp[mode]}</small>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <fieldset>
                    <legend>Authorized workspaces</legend>
                    {snapshot.projects.map((p) => (
                      <label className="org-check" key={p.id}>
                        <input
                          type="checkbox"
                          checked={editing.permissions.projectIds.includes(
                            p.id,
                          )}
                          onChange={(e) =>
                            setEditing({
                              ...editing,
                              permissions: {
                                ...editing.permissions,
                                projectIds: e.target.checked
                                  ? [...editing.permissions.projectIds, p.id]
                                  : editing.permissions.projectIds.filter(
                                      (id) => id !== p.id,
                                    ),
                              },
                            })
                          }
                        />
                        {p.name}
                      </label>
                    ))}
                  </fieldset>
                  <label className="org-check">
                    <input
                      type="checkbox"
                      checked={editing.enabled}
                      onChange={(e) =>
                        setEditing({ ...editing, enabled: e.target.checked })
                      }
                    />
                    Enabled for future tasks (active work keeps its approved
                    assignment)
                  </label>
                  <label className="org-check">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    I authorize the selected access: file edits and/or running
                    commands in the selected workspaces
                  </label>
                  <p className="capability-note">
                    <ShieldCheck size={14} />
                    No SSH or production connectors are configured. Running
                    commands gives a terminal and public internet inside Docker;
                    commands can change files even without edit tools, so those
                    runs always save a checkpoint first. Sensitive remote
                    operations require explicit task authorization and
                    credentials; skills do not grant them.
                  </p>
                  {compatibility.length > 0 && (
                    <div className="org-issues" role="status">
                      {compatibility.map((s) => (
                        <p key={s}>{s}</p>
                      ))}
                    </div>
                  )}
                  <div className="org-actions">
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const r = await studioRequest<{ issues: string[] }>(
                            `/org/instances/${editing.id}/configure`,
                            {
                              instance: editing,
                              approveWorkspaceEdits: consent,
                            },
                          );
                          setIssues(r.issues);
                        })
                      }
                    >
                      Save instance configuration
                    </button>
                  </div>
                </details>
                <details className="compact-details">
                  <summary>Instance actions</summary>
                  <div className="org-actions">
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const r = await studioRequest<{
                            instance: AgentInstance;
                          }>(`/org/instances/${editing.id}/clone`, {
                            name: editing.name + " · clone",
                          });
                          setSelected(r.instance.id);
                        })
                      }
                    >
                      Clone agent
                    </button>
                    <button
                      className="button danger"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await studioRequest(
                            `/org/instances/${editing.id}/remove`,
                            {},
                          );
                          setSelected(undefined);
                          setEditing(undefined);
                        })
                      }
                    >
                      Archive instance
                    </button>
                  </div>
                </details>
                <details className="compact-details">
                  <summary>Skills · {editing.skillIds.length} attached</summary>
                  <h4>Attached skills</h4>
                  {editing.skillIds.map((id) => (
                    <div className="org-attached" key={id}>
                      <span>
                        {org.skills.find((s) => s.id === id)?.name || id}
                      </span>
                      <button
                        className="text-button"
                        onClick={() =>
                          void assign(
                            editing,
                            editing.skillIds.filter((s) => s !== id),
                          )
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <h4>Reusable presets</h4>
                  <div className="org-actions">
                    {org.presets.map((p) => (
                      <button
                        key={p.id}
                        className="button small"
                        onClick={() =>
                          void assign(editing, [
                            ...editing.skillIds,
                            ...p.skillIds,
                          ])
                        }
                      >
                        Apply {p.name}
                      </button>
                    ))}
                  </div>
                  <form
                    className="org-preset-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(async () => {
                        await studioRequest("/org/presets", {
                          id:
                            "preset_" + crypto.randomUUID().replaceAll("-", ""),
                          name: presetName,
                          skillIds: editing.skillIds,
                        });
                        setPresetName("");
                      });
                    }}
                  >
                    <input
                      aria-label="Skill preset name"
                      required
                      value={presetName}
                      onChange={(e) => setPresetName(e.target.value)}
                      placeholder="Preset name"
                    />
                    <button className="button" disabled={busy}>
                      Save attached skills as preset
                    </button>
                  </form>
                </details>
                <details className="compact-details">
                  <summary>Task history</summary>
                  {snapshot.tasks
                    .filter((t) => instanceOf(t) === editing.id)
                    .slice(0, 8)
                    .map((t) => (
                      <button
                        className="org-history text-button"
                        key={t.id}
                        onClick={() => onTask(t.id)}
                      >
                        {t.title} · {t.state}
                      </button>
                    ))}
                </details>
              </section>
            )}
          </div>
          <aside
            className="org-skill-drawer"
            aria-label="Searchable skill drawer"
          >
            <h3>
              <BookOpen size={17} />
              Skill library
            </h3>
            <label className="org-search">
              <Search size={15} />
              <input
                aria-label="Search skills"
                placeholder="Search discipline or skill…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            {org.skills
              .filter((s) =>
                `${s.name} ${s.discipline} ${s.description}`
                  .toLowerCase()
                  .includes(query),
              )
              .map((s) => (
                <article
                  key={s.id}
                  className="org-skill"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-studio-skill", s.id);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  data-skill={s.id}
                >
                  <div>
                    <GripVertical size={15} />
                    <strong>{s.name}</strong>
                  </div>
                  <small>
                    {s.discipline} ·{" "}
                    {s.kind === "instruction"
                      ? "Instructions only"
                      : "Executable integration declaration"}
                  </small>
                  <details>
                    <summary>Details & requirements</summary>
                    <p>{s.description}</p>
                    <small>
                      Tools: {s.compatibleTools.join(", ")}
                      <br />
                      Permissions: {s.requiredPermissions.join(", ") || "none"}
                      {s.dependencies.length > 0 && (
                        <>
                          <br />
                          Dependencies: {s.dependencies.join(", ")}
                        </>
                      )}
                    </small>
                  </details>
                  <button
                    className="button small"
                    disabled={!editing || busy}
                    onClick={() =>
                      editing &&
                      void assign(editing, [...editing.skillIds, s.id])
                    }
                  >
                    Assign to selected agent
                  </button>
                </article>
              ))}
            <p className="subtle">
              Drag with a pointer, or select a teammate and use Assign.
              Integration declarations never install tools or grant credentials.
            </p>
          </aside>
        </div>
      )}
      {tab === "templates" && (
        <div className="org-template-library">
          <TemplateDrawer
            preferredProvider={preferredProvider}
            guided={guided}
            onGuidedAdd={onGuidedAdd}
            org={org}
            templates={templateCatalog}
            departmentId={departmentId}
            onChanged={onChanged}
          />
          <details className="compact-details">
            <summary>Agency source & updates</summary>
            <div className="org-agency">
              <h3>Agency Agents · optional source</h3>
              <p>
                <a
                  href="https://github.com/msitarzewski/agency-agents"
                  target="_blank"
                  rel="noreferrer"
                >
                  msitarzewski/agency-agents
                </a>{" "}
                · import the full pinned library or preview individual profiles.
              </p>
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  void act(async () =>
                    setCatalog(await studioRequest("/org/agency")),
                  )
                }
              >
                Discover Agency profiles
              </button>
              {!catalog && <AgencyBulkImport onChanged={onChanged} />}
              {catalog && (
                <>
                  <AgencyBulkImport
                    revision={catalog.revision}
                    onChanged={onChanged}
                  />
                  <p className="subtle">
                    Pinned revision: {catalog.revision} ·{" "}
                    {catalog.profiles.length} compatible paths
                  </p>
                  <input
                    aria-label="Search Agency profiles"
                    placeholder="Search profiles and disciplines…"
                    value={agencyQuery}
                    onChange={(e) => setAgencyQuery(e.target.value)}
                  />
                  <div className="org-agency-results">
                    {catalog.profiles
                      .filter((p) =>
                        `${p.path} ${p.category}`
                          .toLowerCase()
                          .includes(agencyQuery.toLowerCase()),
                      )
                      .slice(0, 50)
                      .map((p) => (
                        <button
                          className="org-profile-button"
                          disabled={busy}
                          key={p.path}
                          onClick={() =>
                            void act(async () =>
                              setPreview(
                                await studioRequest("/org/agency/preview", {
                                  path: p.path,
                                  revision: catalog.revision,
                                }),
                              ),
                            )
                          }
                        >
                          <strong>{p.label}</strong>
                          <small>
                            {p.category} · {p.path}
                          </small>
                          <span>Preview profile →</span>
                        </button>
                      ))}
                  </div>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        setPreview(undefined);
                        setCatalog(
                          await studioRequest("/org/agency?refresh=true"),
                        );
                      })
                    }
                  >
                    Check upstream for a new revision (existing versions
                    retained)
                  </button>
                </>
              )}
              {preview && (
                <section
                  className="org-profile-preview"
                  aria-label="Agency profile preview"
                >
                  <h3>{preview.template.name}</h3>
                  <p>{preview.template.specialty}</p>
                  {preview.warnings.map((w) => (
                    <p className="capability-note" key={w}>
                      {w}
                    </p>
                  ))}
                  <pre>{preview.template.instructions}</pre>
                  <details>
                    <summary>Required MIT attribution and license</summary>
                    <p>
                      {preview.template.source?.repository} ·{" "}
                      {preview.template.source?.path} ·{" "}
                      {preview.template.source?.revision}
                    </p>
                    <pre>{preview.template.source?.licenseText}</pre>
                  </details>
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await studioRequest("/org/agency/import", {
                          templateId: preview.template.id,
                          confirm: true,
                        });
                        setTemplateId(preview.template.id);
                      })
                    }
                  >
                    Import this template version only
                  </button>
                </section>
              )}
            </div>
          </details>
        </div>
      )}
      {tab === "global" && (
        <div className="org-global-detail">
          <GlobalStudioOverview snapshot={snapshot} onTask={onTask} />
          <h3>Shared scheduler</h3>
          <p>
            Ollama is shared across every instance. Local concurrency stays at
            one for this Apple Silicon workstation. Model allocation is checked
            against an owner budget; host free memory is not inferred from
            Docker.
          </p>
          {resource && (
            <>
              <p>
                Memory budget:{" "}
                {(resource.policy.localMemoryBudgetBytes / 1024 ** 3).toFixed(
                  1,
                )}{" "}
                GiB · cloud task limit {resource.policy.cloudTaskLimit}
              </p>
              <label>
                Owner local model memory budget (GiB)
                <input
                  type="number"
                  min={1}
                  max={64}
                  defaultValue={
                    resource.policy.localMemoryBudgetBytes / 1024 ** 3
                  }
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (n >= 1 && n <= 64)
                      void act(async () => {
                        setResource({
                          ...resource,
                          policy: await studioRequest("/org/scheduler", {
                            concurrency: 1,
                            localMemoryBudgetBytes: Math.round(n * 1024 ** 3),
                            cloudTaskLimit: resource.policy.cloudTaskLimit,
                          }),
                        });
                      });
                  }}
                />
              </label>
              {resource.error && <p className="error-text">{resource.error}</p>}
            </>
          )}
          <div className="org-all-tasks">
            {snapshot.tasks.slice(0, 50).map((t) => (
              <article key={t.id}>
                <button className="text-button" onClick={() => onTask(t.id)}>
                  {t.title}
                </button>
                <span className={`badge ${t.state}`}>{t.state}</span>
                <small>
                  {org.departments.find((d) => d.id === departmentOf(t))?.name}{" "}
                  · {t.assignment?.instanceName || instanceOf(t)} ·{" "}
                  {t.provider.toUpperCase()} / {t.model}
                </small>
                {t.queueReason && <p>{t.queueReason}</p>}
                <small>
                  {t.usage
                    ? `${t.usage.source} reported: input ${t.usage.inputTokens ?? "unavailable"}, output ${t.usage.outputTokens ?? "unavailable"}`
                    : "Token telemetry unavailable"}{" "}
                  · cost unavailable
                </small>
              </article>
            ))}
          </div>
          <p className="subtle">
            {usage?.scope ||
              "Usage remains absent until a provider reports it."}
          </p>
        </div>
      )}
      {tab === "config" && (
        <div className="org-config">
          <h3>Department rooms and authorized workspaces</h3>
          <p>
            Room changes affect future task context. Active and queued tasks
            retain their reviewed workspace; no background process is stopped.
          </p>
          {org.departments
            .filter((d) => !d.disabled)
            .map((d) => (
              <label className="org-room-setting" key={d.id}>
                {d.name}
                <select
                  aria-label={`${d.name} workspace`}
                  value={d.projectId}
                  onChange={(e) =>
                    void act(async () => {
                      await studioRequest(`/org/departments/${d.id}`, {
                        projectId: e.target.value,
                      });
                    })
                  }
                >
                  {snapshot.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          <form
            className="org-create"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                await studioRequest("/org/departments", {
                  id: "room_" + crypto.randomUUID().replaceAll("-", ""),
                  name: roomName,
                  projectId: roomProject,
                  description: "Custom studio department",
                  accent: "#a786d6",
                  disabled: false,
                });
                setRoomName("");
              });
            }}
          >
            <h4>Create a custom room</h4>
            <label>
              Room name
              <input
                required
                maxLength={80}
                aria-label="New room name"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
              />
            </label>
            <label>
              Authorized workspace
              <select
                value={roomProject}
                onChange={(e) => setRoomProject(e.target.value)}
              >
                {snapshot.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="button primary" disabled={busy}>
              Create department room
            </button>
          </form>
          <h3>Configuration transfer</h3>
          <p>
            Exports contain profiles, license notices and settings; no
            credentials. Imports create new IDs and disabled read-only instances
            without overwriting existing customizations.
          </p>
          <button
            className="button"
            onClick={() =>
              void act(async () => {
                const data = await studioRequest("/org/export"),
                  url = URL.createObjectURL(
                    new Blob([JSON.stringify(data, null, 2)], {
                      type: "application/json",
                    }),
                  );
                const a = document.createElement("a");
                a.href = url;
                a.download = "studio-configuration.json";
                a.click();
                URL.revokeObjectURL(url);
              })
            }
          >
            <Download size={15} />
            Export studio configuration
          </button>
          <label>
            Import configuration JSON
            <textarea
              aria-label="Import studio configuration"
              rows={7}
              value={configText}
              onChange={(e) => {
                setConfigText(e.target.value);
                setConfigPreview(undefined);
              }}
            />
          </label>
          <button
            className="button"
            disabled={busy || !configText}
            onClick={() =>
              void act(async () =>
                setConfigPreview(
                  await studioRequest(
                    "/org/config/preview",
                    JSON.parse(configText),
                  ),
                ),
              )
            }
          >
            Validate import preview
          </button>
          {configPreview && (
            <>
              <p>
                {Object.entries(configPreview.counts)
                  .map(([k, v]) => `${v} ${k}`)
                  .join(" · ")}
              </p>
              {configPreview.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await studioRequest("/org/config/import", {
                      configuration: JSON.parse(configText),
                      confirm: true,
                    });
                    setConfigPreview(undefined);
                    setConfigText("");
                  })
                }
              >
                Import reviewed configuration safely
              </button>
            </>
          )}
          <p className="capability-note">
            Additional filesystem roots require owner-managed PROJECTS_JSON,
            Docker mounts and bridge configuration. This interface cannot
            authorize arbitrary host paths.
          </p>
        </div>
      )}
    </section>
  );
}
