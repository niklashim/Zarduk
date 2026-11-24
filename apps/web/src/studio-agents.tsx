import { useState } from "react";
import { Bot, Settings2, X } from "lucide-react";
import type { Snapshot } from "../../../packages/shared/src/types.js";
import { currentLibraryTemplates } from "../../../packages/shared/src/agency.js";
import { TemplateDrawer } from "./template-drawer.js";
import { studioRequest } from "./director.js";
import { taskStateLabel } from "./task-metrics.js";
import "./organization.css";

export function StudioAgents({
  preferredProvider,
  snapshot,
  departmentId,
  onChanged,
  onError,
  onConfigure,
}: {
  preferredProvider: "local" | "cloud";
  snapshot: Snapshot;
  departmentId: string;
  onChanged: () => void;
  onError: (message: string) => void;
  onConfigure: (id: string) => void;
}) {
  const org = snapshot.organization!;
  const [busy, setBusy] = useState<string>();
  const members = org.instances.filter(
    (a) => a.departmentId === departmentId && !a.removedAt,
  );
  const remove = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await studioRequest(`/org/instances/${id}/remove`, {});
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <div className="agents-simple">
      <section className="panel">
        <header className="panel-head">
          <h2>
            <Bot size={18} />
            In this room <span className="subtle">{members.length}</span>
          </h2>
        </header>
        <div className="simple-agent-grid">
          {members.map((a) => {
            const tasks = snapshot.tasks.filter(
              (t) => (t.agentInstanceId || t.agentId) === a.id,
            );
            const task =
              tasks.find((t) =>
                ["running", "connecting", "validating"].includes(t.state),
              ) ||
              tasks.find((t) => t.state === "draft" && t.intake) ||
              tasks.find((t) =>
                ["queued", "waiting_dependency", "awaiting_approval"].includes(
                  t.state,
                ),
              );
            return (
              <article
                className="simple-agent-card"
                data-agent-instance={a.id}
                key={a.id}
              >
                <button
                  className="agent-remove icon-button"
                  aria-label={`Remove ${a.name} from room`}
                  title="Remove from room; history is kept"
                  disabled={!!busy}
                  onClick={() => void remove(a.id)}
                >
                  <X size={15} />
                </button>
                <span className="agent-icon">
                  <Bot size={22} />
                </span>
                <h3>{a.name}</h3>
                <p>
                  {org.templates.find((t) => t.id === a.templateId)?.specialty}
                </p>
                <span
                  className={`badge ${task?.state || (a.enabled ? "idle" : "disabled")}`}
                >
                  {(task ? taskStateLabel(task) : null) ||
                    (a.enabled ? "idle" : "disabled")}
                </span>
                <button
                  className="text-button"
                  aria-label={`Configure ${a.name}`}
                  onClick={() => onConfigure(a.id)}
                >
                  <Settings2 size={13} /> Instructions & configuration
                </button>
              </article>
            );
          })}
          {!members.length && (
            <p className="subtle">Add an agent from the library below.</p>
          )}
        </div>
      </section>
      <section className="panel">
        <header className="panel-head">
          <h2>Available agents</h2>
        </header>
        <TemplateDrawer
          preferredProvider={preferredProvider}
          org={org}
          templates={currentLibraryTemplates(org.templates, org.instances)}
          departmentId={departmentId}
          onChanged={onChanged}
        />
      </section>
    </div>
  );
}
