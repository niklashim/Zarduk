import { useEffect, useRef, useState } from "react";
import { Bell, X } from "lucide-react";

// A per-browser history of things that wanted the owner's attention, so a
// dismissed suggestion or a missed approval can be found again later.

export type NotificationEntry = {
  id: string;
  kind: "swap" | "approval" | "signoff";
  title: string;
  body: string;
  at: string;
  read: boolean;
  /** swap: the room and header mode the suggestion belongs to. */
  roomId?: string;
  mode?: "local" | "cloud";
  /** approval / signoff: the task to open. */
  taskId?: string;
};

const KEY = "zarduk.notifications";
const CHANGED = "zarduk-notifications";
const LIMIT = 50;
/** Event the swap popup listens to, to reopen itself. */
export const SWAP_REOPEN = "zarduk-swap-reopen";
/** Set before switching rooms so the popup opens itself once mounted. */
export const SWAP_REOPEN_KEY = "zarduk.swapReopen";

function load(): NotificationEntry[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}
function save(entries: NotificationEntry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries.slice(0, LIMIT)));
  } catch {
    /* private mode: history lasts for this tab only */
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Add (or refresh, by id) a notification at the top of the history. */
export function addNotification(entry: Omit<NotificationEntry, "at" | "read">) {
  save([
    { ...entry, at: new Date().toISOString(), read: false },
    ...load().filter((e) => e.id !== entry.id),
  ]);
}
export function removeNotifications(match: (e: NotificationEntry) => boolean) {
  const entries = load();
  const kept = entries.filter((e) => !match(e));
  if (kept.length !== entries.length) save(kept);
}

function useNotifications() {
  const [entries, setEntries] = useState(load);
  useEffect(() => {
    const sync = () => setEntries(load());
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return entries;
}

const when = (iso: string) => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString();
};

/** Header bell with the notification history. */
export function NotificationCenter({
  onOpenTask,
  onOpenRoom,
}: {
  onOpenTask: (taskId: string) => void;
  /** Show the swap suggestion for this room and header mode. */
  onOpenRoom: (roomId: string, mode: "local" | "cloud") => void;
}) {
  const entries = useNotifications();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const unread = entries.filter((e) => !e.read).length;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !panel.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    // Opening the history marks everything as seen.
    if (next && unread) save(load().map((e) => ({ ...e, read: true })));
  };
  const act = (entry: NotificationEntry) => {
    setOpen(false);
    if (entry.kind === "swap" && entry.roomId && entry.mode) {
      try {
        localStorage.removeItem(
          `zarduk.swapDismissed.${entry.roomId}.${entry.mode}`,
        );
        localStorage.setItem(SWAP_REOPEN_KEY, `${entry.roomId}.${entry.mode}`);
      } catch {
        /* the event below still reopens a mounted popup */
      }
      onOpenRoom(entry.roomId, entry.mode);
      window.dispatchEvent(
        new CustomEvent(SWAP_REOPEN, {
          detail: { roomId: entry.roomId, mode: entry.mode },
        }),
      );
    } else if (entry.taskId) onOpenTask(entry.taskId);
  };
  return (
    <div className="notification-center" ref={panel}>
      <button
        type="button"
        className="icon-button"
        aria-label={unread ? `Notifications (${unread} new)` : "Notifications"}
        aria-expanded={open}
        data-tip="Notification history: approvals, sign-offs and suggestions you closed."
        onClick={toggle}
      >
        <Bell size={17} />
        {unread > 0 && <b className="notification-count">{unread}</b>}
      </button>
      {open && (
        <section
          className="notification-panel"
          role="dialog"
          aria-label="Notification history"
        >
          <header>
            <strong>Notifications</strong>
            {entries.length > 0 && (
              <button
                type="button"
                className="button small"
                onClick={() => save([])}
              >
                Clear all
              </button>
            )}
          </header>
          {entries.length ? (
            <ul>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.title}</strong>
                    <small>{entry.body}</small>
                    <small className="subtle">{when(entry.at)}</small>
                  </div>
                  <div className="notification-actions">
                    {(entry.taskId || entry.kind === "swap") && (
                      <button
                        type="button"
                        className="button small primary"
                        onClick={() => act(entry)}
                      >
                        {entry.kind === "swap" ? "Review switch" : "Open"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove “${entry.title}”`}
                      onClick={() =>
                        removeNotifications((e) => e.id === entry.id)
                      }
                    >
                      <X size={14} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="subtle">
              Nothing yet. Approvals, sign-offs and agent suggestions you close
              will show up here.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
