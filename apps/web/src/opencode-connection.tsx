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
export function OpenCodeConnection({ codex = false }: { codex?: boolean }) {
  const [status, setStatus] = useState<OpenCodeStatus>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [attempt, setAttempt] = useState<{
      attemptID: string;
      url: string;
      instructions: string;
    }>();
  const refresh = async () => {
    try {
      setStatus(await studioRequest("/opencode"));
      setError("");
    } catch (e) {
      setStatus(undefined);
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!attempt) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await studioRequest<{
          status: string;
          message?: string;
        }>(`/opencode/auth/${encodeURIComponent(attempt.attemptID)}`);
        if (!active) return;
        if (result.status === "complete") {
          setAttempt(undefined);
          await refresh();
          return;
        }
        if (result.status === "failed" || result.status === "expired") {
          setError(result.message || "Sign-in expired. Try again.");
          setAttempt(undefined);
          return;
        }
      } catch (e) {
        if (!active) return;
        setError((e as Error).message);
        setAttempt(undefined);
        return;
      }
      timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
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
    status.managerCooldown?.until > Date.now();
  return (
    <section aria-label="OpenCode connection" className="codex-connection">
      <h3>{codex ? "Codex subscription" : "OpenCode worker"}</h3>
      <dl className="settings-list">
        <div>
          <dt>Engine</dt>
          <dd>
            {status
              ? `OpenCode ${status.version}`
              : error
                ? "Unavailable"
                : "Checking…"}
          </dd>
        </div>
        <div>
          <dt>ChatGPT subscription</dt>
          <dd>
            {status
              ? status.connected
                ? "Connected"
                : "Sign-in required in OpenCode"
              : error
                ? "Unknown"
                : "Checking…"}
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
      {!codex && (
        <details className="compact-details">
          <summary>Legacy routing settings</summary>
          <p>
            These settings apply to older requests saved with Auto routing. New
            requests use the Local or Cloud selection in the header.
          </p>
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
        </details>
      )}
      {codex && !status?.connected && !attempt && (
        <button
          className="button primary"
          disabled={busy || !status}
          onClick={() => void connect()}
        >
          {busy ? "Starting sign-in…" : "Connect ChatGPT subscription"}
        </button>
      )}
      {codex && status?.connected && (
        <button
          className="button primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await studioRequest("/codex/config", {
                enabled: !status.enabled,
              });
              await refresh();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {status.enabled
            ? "Disable Codex execution"
            : "Enable approved Codex tasks"}
        </button>
      )}
      <button
        className="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await refresh();
          } finally {
            setBusy(false);
          }
        }}
      >
        Check OpenCode connection
      </button>
      {codex && attempt && (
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
