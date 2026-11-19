import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";
import type { Project } from "../../../packages/shared/src/types.js";

export function ProjectPicker({
  onSelect,
  onClose,
}: {
  onSelect: (p: Project) => Promise<void>;
  onClose: () => void;
}) {
  const [relative, setRelative] = useState(""),
    [folders, setFolders] = useState<{ name: string; relativePath: string }[]>(
      [],
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setBusy(true);
    void studioRequest<{ folders: typeof folders }>("/projects/browse", {
      relativePath: relative,
    })
      .then((v) => {
        if (live) {
          setFolders(v.folders);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [relative]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="modal-overlay">
      <section
        className="modal project-picker"
        role="dialog"
        aria-modal="true"
        aria-label="Open project folder"
      >
        <header>
          <h2>Open project folder</h2>
          <button className="button" onClick={onClose}>
            Close
          </button>
        </header>
        <p className="subtle">
          Choose a folder from your mounted projects. Your team will work in
          this folder.
        </p>
        <div className="project-picker-path">
          <button
            className="button"
            disabled={!relative || busy}
            onClick={() =>
              setRelative(relative.split("/").slice(0, -1).join("/"))
            }
          >
            Up
          </button>
          <code>{relative || "Projects"}</code>
        </div>
        <div className="project-picker-folders">
          {folders.map((f) => (
            <button
              className="button"
              key={f.relativePath}
              disabled={busy}
              onClick={() => setRelative(f.relativePath)}
            >
              📁 {f.name}
            </button>
          ))}
          {!busy && !folders.length && <p className="subtle">No subfolders</p>}
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <footer>
          <button
            className="button primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const p = await studioRequest<Project>("/projects/register", {
                  relativePath: relative,
                });
                await onSelect(p);
                onClose();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Use this folder
          </button>
        </footer>
      </section>
    </div>
  );
}
