import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";

type Topics = { done: boolean; failed: boolean; needsYou: boolean };
type Target = {
  id: string;
  kind: "slack" | "teams";
  name: string;
  host: string;
  mention?: string;
  topics: Topics;
  enabled: boolean;
};
const topicNames: [keyof Topics, string][] = [
  ["done", "Finished"],
  ["failed", "Failed"],
  ["needsYou", "Needs me"],
];
const help = {
  slack:
    "In Slack: api.slack.com/apps → create an app → Incoming Webhooks → Add New Webhook, and pick the channel (or your own direct message). Paste the address it gives you.",
  teams:
    "In Teams: open the channel or chat → ⋯ → Workflows → “Post to a channel when a webhook request is received”, and copy the address it shows at the end.",
};

/** Slack and Teams messages when work finishes, fails or waits for the owner. */
export function NotificationTargets() {
  const [targets, setTargets] = useState<Target[]>();
  const [kind, setKind] = useState<Target["kind"]>("slack");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [mention, setMention] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const load = () =>
    studioRequest<Target[]>("/notifications")
      .then(setTargets)
      .catch((e) => setNotice((e as Error).message));
  useEffect(() => void load(), []);
  const act = async (work: () => Promise<unknown>, done = "") => {
    setBusy(true);
    setNotice("");
    try {
      await work();
      setNotice(done);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
      await load();
    }
  };
  return (
    <fieldset className="notify-targets">
      <legend>Slack and Teams</legend>
      <p className="subtle">
        Get a message when a task finishes, fails or waits for you. It carries
        the task's title, ID, agent and outcome (no prompts, reports or file
        contents) and is sent from this computer to Slack or Microsoft.
      </p>
      {targets?.map((target) => (
        <div key={target.id} className="notify-target">
          <label className="scope-option">
            <input
              type="checkbox"
              checked={target.enabled}
              disabled={busy}
              onChange={(e) =>
                void act(() =>
                  studioRequest(`/notifications/${target.id}`, {
                    enabled: e.target.checked,
                  }),
                )
              }
            />
            <span>
              <strong>{target.name}</strong>
              <small>
                {target.kind === "slack" ? "Slack" : "Teams"} · {target.host}
                {target.mention ? ` · mentions ${target.mention}` : ""}
              </small>
            </span>
          </label>
          <div className="notify-topics">
            {topicNames.map(([topic, label]) => (
              <label key={topic}>
                <input
                  type="checkbox"
                  checked={target.topics[topic]}
                  disabled={busy}
                  onChange={(e) =>
                    void act(() =>
                      studioRequest(`/notifications/${target.id}`, {
                        topics: { ...target.topics, [topic]: e.target.checked },
                      }),
                    )
                  }
                />
                {label}
              </label>
            ))}
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void act(
                  () => studioRequest(`/notifications/${target.id}/test`, {}),
                  `Test message sent to ${target.name}.`,
                )
              }
            >
              Send test
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  studioRequest(`/notifications/${target.id}/remove`, {}),
                )
              }
            >
              Remove
            </button>
          </div>
        </div>
      ))}
      <form
        className="notify-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await studioRequest("/notifications", {
              kind,
              name: name.trim() || (kind === "slack" ? "Slack" : "Teams"),
              url: url.trim(),
              ...(kind === "slack" && mention.trim()
                ? { mention: mention.trim() }
                : {}),
            });
            setName("");
            setUrl("");
            setMention("");
          }, "Added. Use Send test to check it arrives.");
        }}
      >
        <select
          aria-label="Service"
          value={kind}
          onChange={(e) => setKind(e.target.value as Target["kind"])}
        >
          <option value="slack">Slack</option>
          <option value="teams">Microsoft Teams</option>
        </select>
        <input
          aria-label="Name"
          placeholder="Name, e.g. #dev-updates"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="Webhook address"
          type="password"
          autoComplete="off"
          required
          placeholder="Webhook address (https://…)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        {kind === "slack" && (
          <input
            aria-label="Slack member ID to mention (optional)"
            placeholder="Mention member ID (optional, U…)"
            maxLength={22}
            value={mention}
            onChange={(e) => setMention(e.target.value)}
          />
        )}
        <button
          type="submit"
          className="button primary"
          disabled={busy || !url.trim()}
        >
          Add
        </button>
      </form>
      <p className="subtle">{help[kind]}</p>
      {notice && <p role="status">{notice}</p>}
    </fieldset>
  );
}
