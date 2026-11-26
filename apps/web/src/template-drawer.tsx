import { useEffect, useState, useRef } from "react";
import { GripVertical, Search, X } from "lucide-react";
import type {
  Organization,
  AgentTemplate,
} from "../../../packages/shared/src/organization.js";
import {
  agencyCategories,
  agencyCategoryLabel,
} from "../../../packages/shared/src/agency.js";
import { studioRequest } from "./director.js";
import {
  permissionMode,
  permissionModeLabels,
} from "../../../packages/shared/src/permissions.js";
import {
  fitForTokens,
  type ProfileFit as Fit,
} from "../../../packages/shared/src/local-agents.js";
import type { AgentInstance } from "../../../packages/shared/src/organization.js";
import { usePreference, type AgentScope } from "./preferences.js";

const fitOptions: { id: Fit; label: string }[] = [
  { id: "tiny", label: "Tiny · 4–8K" },
  { id: "compact", label: "Compact" },
  { id: "local16k", label: "Local 16K" },
  { id: "large", label: "Large · Cloud" },
];
const scopeFits: Record<AgentScope, Fit[]> = {
  all: ["tiny", "compact", "local16k", "large"],
  local: ["tiny", "compact", "local16k"],
  cloud: ["large"],
};
const localRank = (t: AgentTemplate) =>
  t.discipline === "local" ? 2 : t.discipline === "tiny" ? 1 : 0;

/** The snapshot omits instruction bodies but keeps their size. */
const fitOf = (t: AgentTemplate) =>
  fitForTokens(
    (t as AgentTemplate & { instructionTokens?: number }).instructionTokens ??
      Math.ceil(t.instructions.length / 4),
  );

export function TemplateDrawer({
  preferredProvider,
  guided,
  onGuidedAdd,
  org,
  templates,
  departmentId,
  onChanged,
}: {
  preferredProvider: "local" | "cloud";
  guided?: boolean;
  onGuidedAdd?: (roomId: string) => void;
  org: Organization;
  templates: AgentTemplate[];
  departmentId: string;
  onChanged: () => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState(
    guided ? agencyCategoryLabel("local") : "",
  );
  const [scope] = usePreference("agentScope");
  const [fits, setFits] = useState<Fit[]>(() => scopeFits[scope]);
  useEffect(() => setFits(scopeFits[scope]), [scope]);
  const [targetRoom, setTargetRoom] = useState(departmentId);
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<AgentTemplate>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    previewHeading.current?.focus();
  }, [preview?.id]);
  useEffect(() => setTargetRoom(departmentId), [departmentId]);
  useEffect(() => setPage(0), [search, category, fits]);
  const rooms = org.departments.filter((d) => !d.disabled);
  const groups = Array.from(
    new Set(templates.map((t) => agencyCategoryLabel(t.discipline))),
  ).sort();
  const matches = templates
    .filter(
      (t) =>
        (!category || agencyCategoryLabel(t.discipline) === category) &&
        fits.includes(fitOf(t).fit) &&
        `${t.name} ${t.specialty} ${agencyCategoryLabel(t.discipline)} ${t.source?.path || ""}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    // Compact local profiles first: they're the best fit for small models.
    // Tiny ones follow, ahead of the full library.
    .sort((a, b) => localRank(b) - localRank(a));
  const pages = Math.max(1, Math.ceil(matches.length / 24));
  const current = Math.min(page, pages - 1);
  const purpose = Object.values(agencyCategories).find(
    (c) => c.label === category,
  )?.purpose;
  const add = async (id: string, roomId: string) => {
    const template = templates.find((t) => t.id === id);
    const room = rooms.find((d) => d.id === roomId);
    if (!template || !room || busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const { instance } = await studioRequest<{ instance: AgentInstance }>(
        "/org/instances",
        {
          templateId: id,
          preferredProvider,
          departmentId: roomId,
          name: template.name,
        },
      );
      setNotice(
        `Added ${template.name} to ${room.name} · ${permissionModeLabels[permissionMode(instance.permissions)].toLowerCase()}. No task started.`,
      );
      onChanged();
      if (guided) onGuidedAdd?.(roomId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="template-drawer" aria-label="Categorized agent library">
      <div className="template-library-heading">
        <div>
          <h3>Agent library</h3>
          <p>
            {templates.length} reusable templates · drag to a room or add with a
            button
          </p>
        </div>
      </div>
      {guided && (
        <p role="status">
          Choose the room under <strong>Add agents to</strong>, then click{" "}
          <strong>Add to room</strong> on a specialist. Compact profiles suit
          local models; use the category menu for the full library.
        </p>
      )}
      <div className="template-library-filters">
        <label className="org-search">
          <Search size={15} />
          <input
            aria-label="Search agent templates"
            placeholder="Find an agent or specialty…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Category
          <select
            aria-label="Agent template category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g} (
                {
                  templates.filter(
                    (t) => agencyCategoryLabel(t.discipline) === g,
                  ).length
                }
                )
              </option>
            ))}
          </select>
        </label>
        <fieldset className="fit-filter">
          <legend>Profile size</legend>
          {fitOptions.map((o) => (
            <label key={o.id}>
              <input
                type="checkbox"
                checked={fits.includes(o.id)}
                onChange={(e) =>
                  setFits((old) =>
                    e.target.checked
                      ? [...old, o.id]
                      : old.filter((f) => f !== o.id),
                  )
                }
              />
              {o.label} ({templates.filter((t) => fitOf(t).fit === o.id).length}
              )
            </label>
          ))}
        </fieldset>
        <label>
          Add agents to
          <select
            aria-label="Agent destination room"
            value={targetRoom}
            onChange={(e) => setTargetRoom(e.target.value)}
          >
            {rooms.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        className="template-room-targets"
        aria-label="Drop an agent into a room"
      >
        {rooms.map((d) => (
          <button
            key={d.id}
            className={`template-room-target ${targetRoom === d.id ? "selected" : ""}`}
            disabled={busy}
            aria-label={`Drop agent into ${d.name}`}
            onClick={() => setTargetRoom(d.id)}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(e) => {
              e.preventDefault();
              void add(
                e.dataTransfer.getData("application/x-zarduk-template"),
                d.id,
              );
            }}
            data-room-drop={d.id}
          >
            <strong>{d.name}</strong>
            <small>
              {
                org.instances.filter(
                  (a) => a.departmentId === d.id && !a.removedAt,
                ).length
              }{" "}
              agents · drop to add
            </small>
          </button>
        ))}
      </div>
      {notice && (
        <p role="status" className="template-notice">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="org-issues">
          {error}
        </p>
      )}
      <div className="template-results-heading">
        <span>
          {matches.length} matching templates{category ? ` · ${category}` : ""}
        </span>
        {purpose && <p>{purpose}</p>}
      </div>
      <div className="org-template-grid">
        {matches.slice(current * 24, (current + 1) * 24).map((t) => (
          <article
            key={t.id}
            data-agent-template={t.id}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("application/x-zarduk-template", t.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
          >
            <span className="template-category">
              <GripVertical size={13} />
              {agencyCategoryLabel(t.discipline)}
            </span>
            <span
              className={`fit-badge fit-${fitOf(t).fit}`}
              title={`Profile adds about ${fitOf(t).tokens.toLocaleString("en-US")} tokens to every task prompt. Compact and 16K profiles leave room for your files on a 16K local model. Tiny profiles suit 4–8K models in manager chat and Ollama analysis.`}
            >
              {fitOf(t).label} · ~{fitOf(t).tokens.toLocaleString("en-US")}{" "}
              tokens
            </span>
            <h4>{t.name}</h4>
            <p className="template-specialty">{t.specialty}</p>
            <small>
              {t.source ? "Agency Agents · MIT" : "Zarduk template"}
              {t.importNotes?.length ? " · sanitized" : ""}
            </small>
            <div className="org-actions">
              <button
                className="button small"
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    setPreview(
                      await studioRequest<AgentTemplate>(
                        `/org/templates/${encodeURIComponent(t.id)}`,
                      ),
                    );
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
                aria-label={`Preview ${t.name}`}
                data-tip="Read the full profile before adding it. Nothing changes."
              >
                Preview
              </button>
              <button
                className="button small primary"
                disabled={busy || !targetRoom}
                onClick={() => void add(t.id, targetRoom)}
                aria-label={`Add ${t.name} to room`}
                data-tip="Add a copy of this agent to the room chosen under 'Add agents to'. Its access follows the room; you can change it afterwards. No task starts."
              >
                Add to room
              </button>
            </div>
          </article>
        ))}
      </div>
      {!matches.length && (
        <p className="subtle">
          No templates match. Try another category or search.
        </p>
      )}
      <div className="template-pagination">
        <button
          className="button small"
          disabled={current === 0}
          onClick={() => setPage(current - 1)}
        >
          Previous templates
        </button>
        <span>
          Page {current + 1} / {pages}
        </span>
        <button
          className="button small"
          disabled={current + 1 >= pages}
          onClick={() => setPage(current + 1)}
        >
          Next templates
        </button>
      </div>
      {preview && (
        <section
          className="template-local-preview"
          aria-label="Imported template preview"
        >
          <header>
            <h3 ref={previewHeading} tabIndex={-1}>
              {preview.name}
            </h3>
            <button
              className="icon-button"
              aria-label="Close template preview"
              onClick={() => setPreview(undefined)}
            >
              <X size={16} />
            </button>
          </header>
          <p>{preview.specialty}</p>
          <small>
            {agencyCategoryLabel(preview.discipline)} · instruction profile ·
            read-only default
          </small>
          {preview.importNotes?.map((n) => (
            <p key={n} className="capability-note">
              {n}
            </p>
          ))}
          <pre>{preview.instructions}</pre>
          {preview.source && (
            <details>
              <summary>Source & MIT license</summary>
              <a
                href={`${preview.source.repository}/blob/${preview.source.revision}/${preview.source.path}`}
                target="_blank"
                rel="noreferrer"
              >
                {preview.source.path} · {preview.source.revision}
              </a>
              <pre>{preview.source.licenseText}</pre>
            </details>
          )}
          <button
            className="button primary"
            disabled={busy}
            onClick={() => void add(preview.id, targetRoom)}
          >
            Add previewed agent to room
          </button>
        </section>
      )}
    </section>
  );
}
