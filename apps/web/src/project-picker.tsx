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
            <p className="subtle">
              Choose a folder within the Docker projects mount.
            </p>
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
