import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";
import { NotificationTargets } from "./notification-targets.js";
import { themes, usePreference, type AgentScope } from "./preferences.js";

type Automation = {
  commitMode: "auto" | "review" | "off";
  localFallback: boolean;
  learnNotes: boolean;
};
const commitModes: {
  id: Automation["commitMode"];
  name: string;
  text: string;
}[] = [
  {
    id: "auto",
    name: "Commit when a task finishes",
    text: "Agents keep working without waiting for you. Each commit names its task, so History shows what was done.",
  },
  {
    id: "review",
    name: "Hold for my review",
    text: "Finished changes wait under History until you commit them.",
  },
  {
    id: "off",
    name: "Don't commit",
    text: "Changes stay in the working tree for you to commit yourself.",
  },
];

/** Saved in Studio (not per browser): they change what runs without you. */
function AutomationSettings() {
  const [value, setValue] = useState<Automation>();
  const [notice, setNotice] = useState("");
  useEffect(() => {
    void studioRequest<Automation>("/automation")
      .then(setValue)
      .catch((e) => setNotice((e as Error).message));
  }, []);
  const save = (change: Partial<Automation>) =>
    void studioRequest<Automation>("/automation", change)
      .then((saved) => {
        setValue(saved);
        setNotice("");
      })
      .catch((e) => setNotice((e as Error).message));
  return (
    <fieldset>
      <legend>Working without you</legend>
      {!value && <p className="subtle">{notice || "Loading…"}</p>}
      {value && (
        <>
          <label className="scope-option">
            <input
              type="checkbox"
              checked={value.localFallback}
              onChange={(e) => save({ localFallback: e.target.checked })}
            />
            <span>
              <strong>Continue on the local model when Cloud runs out</strong>
              <small>
                When a Cloud task hits its usage limit, it carries on with your
                local model. Agents with a large profile use their compact local
                edition for that run. Off: the task stops and waits for you.
              </small>
            </span>
          </label>
          <label className="scope-option">
            <input
              type="checkbox"
              checked={value.learnNotes}
              onChange={(e) => save({ learnNotes: e.target.checked })}
            />
            <span>
              <strong>Let agents suggest project notes</strong>
              <small>
                Agents may end a report with a lasting fact about the project,
                such as a command that works. You decide under Project guidance
                which ones go into AGENTS.md.
              </small>
            </span>
          </label>
          <div className="scope-options">
            {commitModes.map((mode) => (
              <label key={mode.id} className="scope-option">
                <input
                  type="radio"
                  name="commit-mode"
                  value={mode.id}
                  checked={value.commitMode === mode.id}
                  onChange={() => save({ commitMode: mode.id })}
                />
                <span>
                  <strong>{mode.name}</strong>
                  <small>{mode.text}</small>
                </span>
              </label>
            ))}
          </div>
          <p className="subtle">
            Commits include only the files a task changed, on the branch that is
            checked out. Nothing is pushed.
          </p>
          {notice && <p className="error-text">{notice}</p>}
        </>
      )}
    </fieldset>
  );
}

const scopes: { id: AgentScope; name: string; description: string }[] = [
  {
    id: "all",
    name: "All agents",
    description: "Every profile in the library.",
  },
  {
    id: "local",
    name: "Local-friendly",
    description:
      "Compact and 16K profiles that leave room for your files on a local model.",
  },
  {
    id: "cloud",
    name: "Full profiles for Cloud",
    description:
      "The detailed library profiles, best with 32K+ or Cloud models.",
  },
];

export function SettingsPanel() {
  const [theme, setTheme] = usePreference("theme");
  const [scope, setScope] = usePreference("agentScope");
  const [notify, setNotify] = usePreference("notify");
  const notificationsBlocked =
    typeof Notification === "undefined" || Notification.permission === "denied";
  return (
    <div className="detail-content settings-panel">
      <fieldset>
        <legend>Theme</legend>
        <div className="theme-options">
          {themes.map((t) => (
            <label
              key={t.id}
              className={
                theme === t.id ? "theme-option selected" : "theme-option"
              }
            >
              <input
                type="radio"
                name="theme"
                value={t.id}
                checked={theme === t.id}
                onChange={() => setTheme(t.id)}
              />
              <span className="theme-swatch" aria-hidden="true">
                {t.swatch.map((c) => (
                  <i key={c} style={{ background: c }} />
                ))}
              </span>
              <strong>{t.name}</strong>
              <small>{t.description}</small>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Agent library shows</legend>
        <div className="scope-options">
          {scopes.map((s) => (
            <label key={s.id} className="scope-option">
              <input
                type="radio"
                name="agent-scope"
                value={s.id}
                checked={scope === s.id}
                onChange={() => setScope(s.id)}
              />
              <span>
                <strong>{s.name}</strong>
                <small>{s.description}</small>
              </span>
            </label>
          ))}
        </div>
        <p className="subtle">
          The library opens with this filter; you can still change it there.
          Saved in this browser.
        </p>
      </fieldset>
      <AutomationSettings />
      <NotificationTargets />
      <fieldset>
        <legend>Notifications</legend>
        <label className="scope-option">
          <input
            type="checkbox"
            checked={notify === "on"}
            disabled={notificationsBlocked}
            onChange={async (e) => {
              if (!e.target.checked) return setNotify("off");
              const permission = await Notification.requestPermission();
              setNotify(permission === "granted" ? "on" : "off");
            }}
          />
          <span>
            <strong>Tell me when something needs me</strong>
            <small>
              {notificationsBlocked
                ? "Notifications are blocked for this site in your browser settings."
                : "A browser notification when a task or stage waits for your approval or an epic is ready for sign-off, while this tab is in the background."}
            </small>
          </span>
        </label>
      </fieldset>
    </div>
  );
}
