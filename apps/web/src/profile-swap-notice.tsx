import { useMemo, useState } from "react";
import { ArrowRightLeft, X } from "lucide-react";
import type {
  AgentInstance,
  AgentTemplate,
} from "../../../packages/shared/src/organization.js";
import { swapTarget } from "../../../packages/shared/src/profile-swaps.js";
import { fitForTokens } from "../../../packages/shared/src/local-agents.js";
import { studioRequest } from "./director.js";

const tokens = (t: AgentTemplate) =>
  (t as AgentTemplate & { instructionTokens?: number }).instructionTokens ??
  Math.ceil(t.instructions.length / 4);

function readDismissed(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Suggests switching a room's agents between their compact local editions and
 * full library profiles when the header's Local/Cloud mode doesn't match the
 * profiles in the room. Never changes anything without the owner's click.
 */
export function ProfileSwapNotice({
  mode,
  roomId,
  roomName,
  members,
  templates,
  onChanged,
}: {
  mode: "local" | "cloud";
  roomId: string;
  roomName: string;
  members: AgentInstance[];
  templates: AgentTemplate[];
  onChanged: () => void | Promise<void>;
}) {
  const suggestions = useMemo(
    () =>
      members.flatMap((agent) => {
        const current = templates.find((t) => t.id === agent.templateId);
        const target = current && swapTarget(current, mode, templates);
        return current && target ? [{ agent, current, target }] : [];
      }),
    [members, templates, mode],
  );
  // Dismissal is tied to this exact set of suggestions, so a changed team
  // (or switching mode) brings the notice back.
  const signature = suggestions
    .map((s) => `${s.agent.id}:${s.target.id}`)
    .join(",");
  const storageKey = `zarduk.swapDismissed.${roomId}.${mode}`;
  const [dismissed, setDismissed] = useState(() => readDismissed(storageKey));
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [replaceEdited, setReplaceEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = selected ?? suggestions.map((s) => s.agent.id);
  if (!suggestions.length || readDismissed(storageKey) === signature)
    return null;
  if (dismissed === signature) return null;
  const toLocal = mode === "local";
  const dismiss = () => {
    try {
      localStorage.setItem(storageKey, signature);
    } catch {
      /* dismissal lasts for this view only */
    }
    setDismissed(signature);
  };
  const apply = async () => {
    setBusy(true);
    setError("");
    const failed: string[] = [];
    for (const s of suggestions.filter((s) => chosen.includes(s.agent.id)))
      try {
        await studioRequest(`/org/instances/${s.agent.id}/swap-profile`, {
          templateId: s.target.id,
          discardCustomInstructions: replaceEdited,
        });
      } catch (e) {
        failed.push(`${s.agent.name}: ${(e as Error).message}`);
      }
    setBusy(false);
    await onChanged();
    if (failed.length) setError(failed.join(" "));
    else setOpen(false);
  };
  return (
    <aside
      className="profile-swap-notice"
      role="dialog"
      aria-modal="false"
      aria-label={
        toLocal ? "Use compact local agents" : "Use full agent profiles"
      }
    >
      <header>
        <ArrowRightLeft size={16} />
        <strong>
          {toLocal
            ? `${suggestions.length} agent${suggestions.length === 1 ? "" : "s"} in ${roomName} ${suggestions.length === 1 ? "has a profile" : "have profiles"} too large for local models`
            : `${roomName} uses compact local agents while Cloud is selected`}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss suggestion"
          onClick={dismiss}
        >
          <X size={15} />
        </button>
      </header>
      <p className="subtle">
        {toLocal
          ? "Large profiles take thousands of tokens from a small model's context on every task. Switch to compact local editions; you can switch back any time."
          : "Cloud models have room for the detailed library profiles, which usually give better results. You can switch back any time."}
      </p>
      {open ? (
        <>
          <ul className="profile-swap-list">
            {suggestions.map((s) => (
              <li key={s.agent.id}>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={chosen.includes(s.agent.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...chosen, s.agent.id]
                          : chosen.filter((id) => id !== s.agent.id),
                      )
                    }
                  />
                  <span>
                    <strong>{s.agent.name}</strong>
                    <small>
                      {s.current.name} (~
                      {tokens(s.current).toLocaleString("en-US")} tokens) →{" "}
                      {s.target.name} (~
                      {tokens(s.target).toLocaleString("en-US")} tokens,{" "}
                      {fitForTokens(tokens(s.target)).label})
                    </small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <label className="profile-swap-edited">
            <input
              type="checkbox"
              checked={replaceEdited}
              disabled={busy}
              onChange={(e) => setReplaceEdited(e.target.checked)}
            />
            Also replace instructions I edited
          </label>
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          <div className="profile-swap-actions">
            <button
              type="button"
              className="button primary"
              disabled={busy || !chosen.length}
              onClick={() => void apply()}
            >
              {busy
                ? "Switching…"
                : `Switch ${chosen.length} agent${chosen.length === 1 ? "" : "s"}`}
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </div>
          <p className="subtle">
            Agents keep their name, model, permissions and history. Finished
            tasks keep the instructions they ran with.
          </p>
        </>
      ) : (
        <div className="profile-swap-actions">
          <button
            type="button"
            className="button primary"
            onClick={() => setOpen(true)}
          >
            Review and switch
          </button>
          <button type="button" className="button" onClick={dismiss}>
            Not now
          </button>
        </div>
      )}
    </aside>
  );
}
