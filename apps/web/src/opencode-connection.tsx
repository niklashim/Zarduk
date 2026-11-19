import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";
export type OpenCodeStatus = {
  ready: boolean;
  enabled?: boolean;
  version: string;
  connected: boolean;
  subscriptionModel?: string | null;
  freeModels: { id: string; name: string }[];
  managerModel: string;
  managerLocalFallback?: boolean;
  managerLocalModel?: string;
  managerCooldown: { until: number; error: string };
};
export function OpenCodeConnection() {
  const [status, setStatus] = useState<OpenCodeStatus>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [attempt, setAttempt] = useState<any>();
  const refresh = async () => {
    try {
      setStatus(await studioRequest("/opencode"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!attempt) return;
    const timer = setInterval(() => {
      void studioRequest<any>(
        `/opencode/auth/${encodeURIComponent(attempt.attemptID)}`,
      )
        .then((v) => {
          if (v.status === "complete") {
            setAttempt(undefined);
            void refresh();
          } else if (v.status === "failed" || v.status === "expired") {
            setError(v.message || "Sign-in expired; try again");
            setAttempt(undefined);
          }
        })
        .catch((e) => setError(e.message));
    }, 2000);
    return () => clearInterval(timer);
  }, [attempt?.attemptID]);
  const connect = async () => {
    setBusy(true);
    try {
      setAttempt(await studioRequest("/opencode/auth/start", {}));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const limited =
    !!status &&
    status.managerModel !== "local" &&
    status.managerCooldown.until > Date.now();
  return (
    <section aria-label="OpenCode connection" className="codex-connection">
      <h3>OpenCode · one execution backend</h3>
      <dl className="settings-list">
        <div>
          <dt>Engine</dt>
          <dd>{status ? `OpenCode ${status.version}` : "Checking…"}</dd>
        </div>
        <div>
          <dt>ChatGPT subscription</dt>
          <dd>
            {status?.connected ? "Connected" : "Sign-in required in OpenCode"}
          </dd>
        </div>
        {status?.connected && (
          <div>
            <dt>Codex model</dt>
            <dd>
              {status.subscriptionModel ||
                "No standard subscription model available"}
            </dd>
          </div>
        )}
      </dl>
      <label>
        Project Manager
        <select
          aria-label="Project Manager model"
          value={status?.managerModel || ""}
          disabled={!status || busy}
          onChange={async (e) => {
            setBusy(true);
            try {
              await studioRequest("/opencode/manager", {
                model: e.target.value,
              });
              await refresh();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <option value="local">Local Ollama through OpenCode</option>
          {status?.freeModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} · hosted free tier
            </option>
          ))}
        </select>
      </label>
      <label className="manager-fallback-toggle">
        <input
          type="checkbox"
          aria-label="Use Ollama when the free manager is rate limited"
          checked={!!status?.managerLocalFallback}
          disabled={busy || !status}
          onChange={async (e) => {
            setBusy(true);
            try {
              await studioRequest("/opencode/manager", {
                localFallback: e.target.checked,
              });
              await refresh();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        />
        Use Ollama when the free manager is rate limited
      </label>
      {limited && (
        <p className="capability-note">
          Free manager rate limited until{" "}
          {new Date(status.managerCooldown.until).toLocaleTimeString()}.
          {status.managerLocalFallback
            ? ` Local Ollama (${status.managerLocalModel || "the configured model"}) handles manager requests during this limit.`
            : " Local fallback is disabled."}
        </p>
      )}
      {!status?.connected && (
        <button
          className="button primary"
          disabled={busy || !status}
          onClick={() => void connect()}
        >
          {busy ? "Starting sign-in…" : "Connect ChatGPT subscription"}
        </button>
      )}
      {status?.connected && !status.enabled && (
        <button
          className="button primary"
          onClick={async () => {
            try {
              await studioRequest("/codex/config", { enabled: true });
              await refresh();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Enable approved Codex tasks
        </button>
      )}
      <button className="button" onClick={() => void refresh()}>
        Check OpenCode connection
      </button>
      {attempt && (
        <section aria-label="ChatGPT sign-in">
          <p>{attempt.instructions}</p>
          <a
            className="button"
            href={attempt.url}
            target="_blank"
            rel="noreferrer"
          >
            Open ChatGPT sign-in
          </a>
          <p className="subtle">
            Finish sign-in in your browser. Credentials stay in OpenCode’s
            private Docker volume.
          </p>
        </section>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <p className="subtle">
        Coding tasks use OpenCode; lightweight local manager requests use Ollama
        directly. Each hosted developer task still needs approval. The manager
        reads the room’s saved agent instructions and uses no execution tools.
      </p>
    </section>
  );
}
