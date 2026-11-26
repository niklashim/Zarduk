import { useEffect, useState } from "react";

// Per-browser display preferences. They change how the dashboard looks and
// what it lists, never what agents may do, so localStorage is the right home.

export const themes = [
  {
    id: "original",
    name: "Original",
    description: "Deep purple with lavender accents",
    swatch: ["#0c0c14", "#14141f", "#ae8af9"],
  },
  {
    id: "graphite",
    name: "Graphite",
    description: "Neutral greys with a calm teal accent",
    swatch: ["#101011", "#191a1a", "#9ae9dc"],
  },
  {
    id: "slate",
    name: "Slate",
    description: "Cool blue-grey with a clear blue accent",
    swatch: ["#0c0f14", "#131820", "#8abef9"],
  },
  {
    id: "charcoal",
    name: "Charcoal",
    description: "Warm charcoal with an amber accent",
    swatch: ["#12100e", "#1c1a17", "#f6c58d"],
  },
  {
    id: "forest",
    name: "Forest",
    description: "Dark green-grey with a fresh green accent",
    swatch: ["#0e1211", "#161d1b", "#9be8bf"],
  },
  {
    id: "light",
    name: "Light",
    description: "Soft daylight greys with a deep violet accent",
    swatch: ["#f4f4f7", "#ededf2", "#3b08a4"],
  },
] as const;
export type ThemeId = (typeof themes)[number]["id"];

/** Which library profiles to show by default: local-sized, cloud-sized or all. */
export type AgentScope = "all" | "local" | "cloud";

type Preferences = {
  theme: ThemeId;
  agentScope: AgentScope;
  /** Browser notifications when something waits for the owner. */
  notify: "on" | "off";
};
const defaults: Preferences = {
  theme: "original",
  agentScope: "all",
  notify: "off",
};
const keys: Record<keyof Preferences, string> = {
  theme: "zarduk.theme",
  agentScope: "zarduk.agentScope",
  notify: "zarduk.notify",
};
const changed = "zarduk-preferences";

function read<K extends keyof Preferences>(key: K): Preferences[K] {
  try {
    return (localStorage.getItem(keys[key]) as Preferences[K]) || defaults[key];
  } catch {
    return defaults[key];
  }
}

export function applyTheme(theme: ThemeId = read("theme")) {
  if (theme === "original") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The browser chrome colour from index.html is dark; match the Light theme.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "light" ? "#f4f4f7" : "#101019");
}

export function savePreference<K extends keyof Preferences>(
  key: K,
  value: Preferences[K],
) {
  try {
    localStorage.setItem(keys[key], value);
  } catch {
    /* Private mode: the choice applies to this tab only. */
  }
  if (key === "theme") applyTheme(value as ThemeId);
  window.dispatchEvent(new CustomEvent(changed, { detail: { key, value } }));
}

/** Read a preference and re-render when it changes anywhere in the app. */
export function usePreference<K extends keyof Preferences>(key: K) {
  const [value, setValue] = useState(() => read(key));
  useEffect(() => {
    const sync = () => setValue(read(key));
    window.addEventListener(changed, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(changed, sync);
      window.removeEventListener("storage", sync);
    };
  }, [key]);
  return [value, (next: Preferences[K]) => savePreference(key, next)] as const;
}

/** Show a notification if the owner opted in and the tab isn't in view. */
export function notifyOwner(title: string, body: string, tag: string) {
  if (read("notify") !== "on" || !document.hidden) return;
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  const note = new Notification(title, { body, tag });
  note.onclick = () => {
    window.focus();
    note.close();
  };
}
