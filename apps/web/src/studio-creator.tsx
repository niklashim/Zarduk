import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Department } from "../../../packages/shared/src/organization.js";
import type { Project } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";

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
  const [team, setTeam] = useState("empty");
  const [projectTools, setProjectTools] = useState(false);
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
              onChange={(e) => {
                setTeam(e.target.value);
                if (!name && e.target.value === "godot")
                  setName("Godot Game Studio");
              }}
            >
              <option value="empty">Empty · add agents yourself</option>
              <option value="godot">Godot game development · 9 agents</option>
            </select>
          </label>
          {team === "godot" && (
            <p className="studio-create-note">
              Project manager, game and level designers, Godot developer,
              technical artist, UI designer, shader developer, audio engineer
              and QA.
            </p>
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
