import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Department } from "../../../packages/shared/src/organization.js";
import type { Project } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";
import {
  generalStudioTeam,
  localAgents,
} from "../../../packages/shared/src/local-agents.js";

type Suggestion = { key: string; reason: string };

export function StudioCreator({
  preferredProvider,
  projects,
  projectId,
  onCreated,
  onClose,
}: {
  preferredProvider: "local" | "cloud";
  projects: Project[];
  projectId: string;
  onCreated: (room: Department) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [workspace, setWorkspace] = useState(projectId);
  const [team, setTeam] = useState("general");
  const [projectTools, setProjectTools] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [extras, setExtras] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    setSuggestions([]);
    setExtras([]);
    void studioRequest<{ suggestions: Suggestion[] }>(
      `/org/team-suggestions?projectId=${encodeURIComponent(workspace)}`,
    )
      .then(({ suggestions }) => {
        if (!live) return;
        setSuggestions(suggestions);
        setExtras(suggestions.map((s) => s.key));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [workspace]);
  const shownSuggestions = suggestions.filter(
    (s) => team !== "general" || !generalStudioTeam.includes(s.key),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(crypto.randomUUID());
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    ref.current?.querySelector("input")?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section
        className="task-dialog studio-creator"
        role="dialog"
        aria-modal="true"
        aria-label="Create a studio"
        ref={ref}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) onClose();
          if (e.key !== "Tab") return;
          const items = ref.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
          );
          if (!items?.length) return;
          if (e.shiftKey && document.activeElement === items[0]) {
            e.preventDefault();
            items[items.length - 1].focus();
          } else if (
            !e.shiftKey &&
            document.activeElement === items[items.length - 1]
          ) {
            e.preventDefault();
            items[0].focus();
          }
        }}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const result = await studioRequest<{ department: Department }>(
                "/org/studios",
                {
                  requestId: requestId.current,
                  name,
                  projectId: workspace,
                  preferredProvider,
                  team,
                  extraAgents: extras.filter((key) =>
                    shownSuggestions.some((s) => s.key === key),
                  ),
                  executionAccess: projectTools ? "project" : "restricted",
                  approveWorkspaceEdits: projectTools,
                },
              );
              await onCreated(result.department);
              onClose();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <header>
            <div>
              <h2>New studio</h2>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close studio dialog"
              disabled={busy}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </header>
          <label>
            Studio name
            <input
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />
          </label>
          <label>
            Workspace
            <select
              value={workspace}
              onChange={(e) => setWorkspace(e.target.value)}
              disabled={busy}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Starting team
            <select
              value={team}
              disabled={busy}
              onChange={(e) => setTeam(e.target.value)}
            >
              <option value="general">General · 3 agents</option>
              <option value="empty">Empty · add agents yourself</option>
            </select>
          </label>
          {team === "general" && (
            <p className="studio-create-note">
              Project Manager, Developer and QA Tester, using compact profiles
              that suit local models. Add specialists from the agent library any
              time.
            </p>
          )}
          {shownSuggestions.length > 0 && (
            <fieldset className="team-suggestions">
              <legend>Suggested for this project</legend>
              {shownSuggestions.map((s) => (
                <label key={s.key}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={extras.includes(s.key)}
                    onChange={(e) =>
                      setExtras((old) =>
                        e.target.checked
                          ? [...old, s.key]
                          : old.filter((k) => k !== s.key),
                      )
                    }
                  />
                  {localAgents.find((a) => a.key === s.key)?.name}{" "}
                  <small>· {s.reason}</small>
                </label>
              ))}
            </fieldset>
          )}
          <label className="studio-create-access">
            <input
              type="checkbox"
              checked={projectTools}
              disabled={busy}
              onChange={(e) => setProjectTools(e.target.checked)}
            />
            Allow project tools: file edits, terminal and web in the selected
            workspace.
          </label>
          {error && (
            <p role="alert" className="studio-create-note error-text">
              {error}
            </p>
          )}
          <footer>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy || !name.trim() || !workspace}
            >
              {busy ? "Creating…" : "Create studio"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
