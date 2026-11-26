import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";
import { HostFolders } from "./host-folders.js";
import type { Project } from "../../../packages/shared/src/types.js";

type FolderListing = {
  relativePath: string;
  hostRoot: string | null;
  canSelect: boolean;
  folders: { name: string; relativePath: string }[];
};

function folderPath(listing: FolderListing) {
  if (!listing.hostRoot) return listing.relativePath;
  if (!listing.relativePath) return listing.hostRoot;
  return listing.hostRoot.replace(/\/$/, "") + "/" + listing.relativePath;
}

export function ProjectPicker({
  onSelect,
  onClose,
}: {
  onSelect: (p: Project) => Promise<void>;
  onClose: () => void;
}) {
  const [location, setLocation] = useState({ path: "" }),
    [address, setAddress] = useState(""),
    [listing, setListing] = useState<FolderListing>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [tab, setTab] = useState<"library" | "mac">("library");
  const relative = listing?.relativePath ?? "";
  useEffect(() => {
    let live = true;
    setBusy(true);
    setError("");
    void studioRequest<FolderListing>("/projects/browse", {
      relativePath: location.path,
    })
      .then((v) => {
        if (live) {
          setListing(v);
          setAddress(folderPath(v));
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
  }, [location]);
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
        <div
          className="project-picker-tabs"
          role="tablist"
          aria-label="Folder source"
        >
          <button
            role="tab"
            aria-selected={tab === "library"}
            className={"button" + (tab === "library" ? " active" : "")}
            onClick={() => setTab("library")}
          >
            Projects library
          </button>
          <button
            role="tab"
            aria-selected={tab === "mac"}
            className={"button" + (tab === "mac" ? " active" : "")}
            onClick={() => setTab("mac")}
          >
            Folders on this Mac
          </button>
        </div>
        {tab === "mac" ? (
          <HostFolders onSelect={onSelect} onClose={onClose} />
        ) : (
          <>
            <div className="project-scope-note">
              <p>
                Zarduk runs in Docker, so it can only see folders inside its
                projects mount:{" "}
                {listing?.hostRoot ? (
                  <code>{listing.hostRoot}</code>
                ) : (
                  <>
                    the folder that contains the Zarduk repository (
                    <code>PROJECTS_ROOT</code> in <code>.env</code>)
                  </>
                )}
                .
              </p>
              <details>
                <summary>What can agents reach?</summary>
                <ul>
                  <li>
                    Agents work inside the folder you pick and everything below
                    it, and nothing outside it. Keep a project in one root
                    folder that holds everything they need: code, assets, docs
                    and config. A sibling folder or a file elsewhere on your Mac
                    isn't reachable.
                  </li>
                  <li>
                    To use a folder outside this mount, share just that folder
                    from <strong>Folders on this Mac</strong> (the containers
                    restart briefly).
                  </li>
                  <li>
                    Or set <code>PROJECTS_ROOT</code> in <code>.env</code> to a
                    parent folder, such as <code>/Users/you/Code</code>, and run{" "}
                    <code>npm run docker:up</code>. Agents with project tools
                    can then reach every project under it.
                  </li>
                </ul>
              </details>
            </div>
            <form
              className="project-picker-path"
              onSubmit={(e) => {
                e.preventDefault();
                setLocation({ path: address });
              }}
            >
              <button
                type="button"
                className="button"
                disabled={!relative || busy}
                onClick={() =>
                  setLocation({
                    path: relative.split("/").slice(0, -1).join("/"),
                  })
                }
              >
                Up
              </button>
              <input
                aria-label="Project folder path"
                placeholder="Projects"
                value={address}
                disabled={busy}
                onChange={(e) => setAddress(e.target.value)}
              />
              <button className="button" disabled={busy}>
                Go
              </button>
            </form>
            <div className="project-picker-folders">
              {listing?.folders.map((f) => (
                <button
                  className="button"
                  key={f.relativePath}
                  disabled={busy}
                  onClick={() => setLocation({ path: f.relativePath })}
                >
                  📁 {f.name}
                </button>
              ))}
              {!busy && listing?.folders.length === 0 && (
                <p className="subtle">No subfolders</p>
              )}
            </div>
            {error && (
              <p role="alert" className="error-text">
                {error}
              </p>
            )}
            <footer>
              <button
                className="button primary"
                disabled={
                  busy || !listing?.canSelect || address !== folderPath(listing)
                }
                onClick={async () => {
                  setBusy(true);
                  try {
                    const p = await studioRequest<Project>(
                      "/projects/register",
                      {
                        relativePath: relative,
                      },
                    );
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
          </>
        )}
      </section>
    </div>
  );
}
