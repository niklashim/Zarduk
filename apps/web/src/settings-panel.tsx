import { themes, usePreference, type AgentScope } from "./preferences.js";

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
