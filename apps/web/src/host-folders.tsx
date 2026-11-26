import { useCallback, useEffect, useRef, useState } from "react";
import { studioRequest } from "./director.js";
import type { Project } from "../../../packages/shared/src/types.js";

// "Folders on this Mac": folders shared one by one through the native host
// bridge. Each is bind-mounted on its own, so agents never see the rest of
// the disk.

type SharedFolder = {
  id: string;
  name: string;
  hostPath: string;
  containerPath: string;
  mounted: boolean;
  projectId?: string;
};
type FolderJob = {
  id: string;
  action: "share" | "unshare";
  folderId: string;
  state: "running" | "done" | "failed";
  log: string[];
  error?: string;
};
type Status = {
  bridge: {
    online: boolean;
    available: boolean;
    message?: string;
    platform?: string;
  };
  folders: SharedFolder[];
  job: FolderJob | null;
};
type HostListing = {
  path: string;
  parent: string | null;
  home: string;
  folders: { name: string; path: string }[];
  shareable: boolean;
  reason?: string;
};
// What the picker is waiting for after it asked the bridge for a change.
type Pending = {
  jobId: string;
  action: "share" | "unshare";
  folderId: string;
  name: string;
  open: boolean;
};

const displayPath = (p: string, home?: string) =>
  home && (p === home || p.startsWith(home + "/"))
    ? "~" + p.slice(home.length)
    : p;

export function HostFolders({
  onSelect,
  onClose,
}: {
  onSelect: (p: Project) => Promise<void>;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<Status>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [adding, setAdding] = useState(false),
    [listing, setListing] = useState<HostListing>(),
    [address, setAddress] = useState(""),
    [confirmRemove, setConfirmRemove] = useState<string>(),
    [pending, setPending] = useState<Pending>(),
    [restarting, setRestarting] = useState(false);
  const pendingRef = useRef<Pending>(undefined);
  pendingRef.current = pending;
  // The parent passes new callbacks on every render; keep polling stable.
  const callbacks = useRef({ onSelect, onClose });
  callbacks.current = { onSelect, onClose };

  const openFolder = useCallback(async (folder: SharedFolder) => {
    const project = await studioRequest<Project>("/projects/register", {
      sharedPath: folder.containerPath,
    });
    await callbacks.current.onSelect(project);
    callbacks.current.onClose();
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await studioRequest<Status>("/host-folders");
      setRestarting(false);
      setStatus(next);
      const wait = pendingRef.current;
      if (!wait || !next.job || next.job.id !== wait.jobId) return next;
      if (next.job.state === "failed") {
        setPending(undefined);
        setError(next.job.error || "The containers didn't restart.");
        return next;
      }
      const folder = next.folders.find((f) => f.id === wait.folderId);
      const settled =
        next.job.state === "done" &&
        (wait.action === "unshare" ? !folder : folder?.mounted);
      if (!settled) return next;
      setPending(undefined);
      if (wait.action === "share" && wait.open && folder)
        await openFolder(folder).catch((e) => setError(e.message));
      return next;
    } catch (e) {
      // While Compose recreates the containers Studio itself is offline.
      if (pendingRef.current) setRestarting(true);
      else setError((e as Error).message);
    }
  }, [openFolder]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(timer);
  }, [pending, refresh]);

  const browse = async (path?: string) => {
    setBusy(true);
    setError("");
    try {
      const next = await studioRequest<HostListing>("/host-folders/browse", {
        ...(path ? { path } : {}),
      });
      setListing(next);
      setAddress(displayPath(next.path, next.home));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const startAdding = () => {
    setAdding(true);
    void browse(listing?.path);
  };
  const chooseInFinder = async () => {
    setBusy(true);
    setError("");
    try {
      const picked = await studioRequest<{ path?: string; cancelled?: true }>(
        "/host-folders/choose",
        {},
      );
      setBusy(false);
      if (picked.path) {
        setAdding(true);
        await browse(picked.path);
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const share = async (path: string, name: string) => {
    setBusy(true);
    setError("");
    try {
      const result = await studioRequest<{
        folder: SharedFolder;
        job: FolderJob | null;
        alreadyShared?: true;
      }>("/host-folders/share", { path });
      setAdding(false);
      if (result.alreadyShared || !result.job) {
        const current = await refresh();
        const folder = current?.folders.find((f) => f.id === result.folder.id);
        if (folder?.mounted) await openFolder(folder);
        else if (result.job?.state === "running")
          setPending({
            jobId: result.job.id,
            action: "share",
            folderId: result.folder.id,
            name,
            open: true,
          });
        return;
      }
      setPending({
        jobId: result.job.id,
        action: "share",
        folderId: result.folder.id,
        name,
        open: true,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const unshare = async (folder: SharedFolder) => {
    setBusy(true);
    setError("");
    setConfirmRemove(undefined);
    try {
      const result = await studioRequest<{ job: FolderJob }>(
        "/host-folders/unshare",
        { id: folder.id },
      );
      setPending({
        jobId: result.job.id,
        action: "unshare",
        folderId: folder.id,
        name: folder.name,
        open: false,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const bridge = status?.bridge;
  const home = listing?.home;
  const locked = busy || Boolean(pending);
  const lastLog = status?.job?.log.at(-1);
  return (
    <div className="host-folders">
      <p className="subtle">
        Share a folder from your Mac with Zarduk. Only that folder is mounted:
        the OpenCode worker can read and write files in it, Studio can read it,
        and nothing else on your Mac becomes visible to agents. Adding or
        removing a folder restarts the containers, which takes about 10–20
        seconds.
      </p>
      {!status && !error && <p className="subtle">Checking the host bridge…</p>}
      {bridge && !bridge.online && (
        <div className="host-folders-callout" role="status">
          <strong>Start the host bridge to add folders</strong>
          <p>
            Studio runs in Docker, so it can only see folders you share through
            the host bridge, a small helper that runs on your Mac. In a
            Terminal, from the Zarduk folder, run:
          </p>
          <code>npm run host:bridge</code>
          <p>Keep that Terminal open while you add or remove folders.</p>
          <button
            className="button"
            disabled={busy}
            onClick={() => void refresh()}
          >
            Check again
          </button>
        </div>
      )}
      {bridge?.online && !bridge.available && (
        <div className="host-folders-callout" role="status">
          <strong>Folder sharing isn't available</strong>
          <p>{bridge.message}</p>
        </div>
      )}
      {pending && (
        <div className="host-folders-progress" role="status">
          <span className="host-folders-spinner" aria-hidden="true" />
          <div>
            <strong>
              {pending.action === "share"
                ? `Mounting ${pending.name}…`
                : `Removing ${pending.name}…`}
            </strong>
            <p className="subtle">
              {restarting
                ? "Restarting the containers. Studio is briefly offline; this page reconnects on its own."
                : lastLog || "Restarting the containers…"}
            </p>
          </div>
        </div>
      )}
      {status && (
        <ul className="host-folders-list" aria-label="Folders on this Mac">
          {status.folders.length === 0 && (
            <li className="subtle">No folders shared yet.</li>
          )}
          {status.folders.map((f) => (
            <li key={f.id}>
              <div className="host-folders-name">
                <strong>📁 {f.name}</strong>
                <span className="subtle" title={f.hostPath}>
                  {f.hostPath}
                </span>
                <span
                  className={
                    "host-folders-badge" + (f.mounted ? " mounted" : "")
                  }
                >
                  {f.mounted ? "Read/write for the worker" : "Not mounted yet"}
                </span>
              </div>
              {confirmRemove === f.id ? (
                <div className="host-folders-confirm">
                  <span>
                    Stop sharing? Containers restart; the files stay on your
                    Mac.
                  </span>
                  <button
                    className="button danger"
                    disabled={locked}
                    onClick={() => void unshare(f)}
                  >
                    Stop sharing
                  </button>
                  <button
                    className="button"
                    onClick={() => setConfirmRemove(undefined)}
                  >
                    Keep
                  </button>
                </div>
              ) : (
                <div className="host-folders-actions">
                  <button
                    className="button primary"
                    disabled={locked || !f.mounted}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await openFolder(f);
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Open
                  </button>
                  <button
                    className="button"
                    disabled={locked || !bridge?.available}
                    aria-label={`Stop sharing ${f.name}`}
                    onClick={() => setConfirmRemove(f.id)}
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {bridge?.available && !adding && (
        <div className="host-folders-add">
          <button
            className="button primary"
            disabled={locked}
            onClick={startAdding}
          >
            Add a folder…
          </button>
          {bridge.platform === "darwin" && (
            <button
              className="button"
              disabled={locked}
              onClick={() => void chooseInFinder()}
            >
              Choose in Finder…
            </button>
          )}
        </div>
      )}
      {bridge?.available && adding && (
        <div className="host-folders-browser">
          <form
            className="project-picker-path"
            onSubmit={(e) => {
              e.preventDefault();
              void browse(address);
            }}
          >
            <button
              type="button"
              className="button"
              disabled={locked || !listing?.parent}
              onClick={() => void browse(listing?.parent || undefined)}
            >
              Up
            </button>
            <button
              type="button"
              className="button"
              disabled={locked}
              onClick={() => void browse()}
            >
              Home
            </button>
            <input
              aria-label="Folder on this Mac"
              placeholder="~/Projects"
              value={address}
              disabled={locked}
              onChange={(e) => setAddress(e.target.value)}
            />
            <button className="button" disabled={locked}>
              Go
            </button>
          </form>
          <div className="project-picker-folders">
            {listing?.folders.map((f) => (
              <button
                className="button"
                key={f.path}
                disabled={locked}
                onClick={() => void browse(f.path)}
              >
                📁 {f.name}
              </button>
            ))}
            {!busy && listing?.folders.length === 0 && (
              <p className="subtle">No subfolders</p>
            )}
          </div>
          {listing && !listing.shareable && listing.reason && (
            <p className="subtle host-folders-reason">{listing.reason}</p>
          )}
          <footer className="host-folders-footer">
            <button
              className="button"
              disabled={busy}
              onClick={() => setAdding(false)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={
                locked ||
                !listing?.shareable ||
                address !== displayPath(listing.path, home)
              }
              onClick={() =>
                listing &&
                void share(
                  listing.path,
                  listing.path.split("/").pop() || listing.path,
                )
              }
            >
              Share and open{" "}
              {listing ? `“${listing.path.split("/").pop()}”` : ""}
            </button>
          </footer>
        </div>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </div>
  );
}
