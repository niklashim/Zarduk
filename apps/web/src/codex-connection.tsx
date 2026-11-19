import { OpenCodeConnection } from "./opencode-connection.js";
import { useEffect, useState } from "react";
import { studioRequest } from "./director.js";
type Connection = {
  adapter: string;
  executionVerified: boolean;
  enabled?: boolean;
  error?: string;
  host?: {
    version: string | null;
    runtime?: "docker" | "native";
    executionAvailable?: boolean;
    executionError?: string;
    authentication: {
      status: string;
      method?: string;
      checkedAt: string;
      error?: string;
    };
  };
};
export function CodexConnection() {
  const [connection, setConnection] = useState<Connection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const check = async () => {
    setBusy(true);
    setError("");
    try {
      setConnection(await studioRequest<Connection>("/codex"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void check();
  }, []);
  if (connection?.adapter === "opencode") return <OpenCodeConnection />;
  const auth = connection?.host?.authentication;
  const container = connection?.host?.runtime === "docker";
  return (
    <section aria-label="Codex connection" className="codex-connection">
      <h3>Codex connection</h3>
      <dl className="settings-list">
        <div>
          <dt>{container ? "Container CLI" : "Host CLI"}</dt>
          <dd>
            {connection?.host?.version || (busy ? "Checking…" : "Unavailable")}
          </dd>
        </div>
        <div>
          <dt>Sign-in</dt>
          <dd>
            {auth?.status === "authenticated"
              ? `Signed in · ${auth.method || "CLI session"}`
              : auth?.status === "not_authenticated"
                ? "Not signed in"
                : auth?.status === "unavailable"
                  ? "CLI unavailable"
                  : "Not verified"}
          </dd>
        </div>
        <div>
          <dt>Dashboard execution</dt>
          <dd>
            {connection?.host?.executionAvailable
              ? connection.enabled
                ? "Read-only tasks · approval required"
                : "Read-only adapter · disabled"
              : container
                ? "Command sandbox unavailable"
                : "Restart host bridge to enable execution"}
          </dd>
        </div>
      </dl>
      {(error ||
        connection?.error ||
        connection?.host?.executionError ||
        auth?.error) && (
        <p role="status" className="org-issues">
          {error ||
            connection?.error ||
            connection?.host?.executionError ||
            auth?.error}
        </p>
      )}
      <button className="button" disabled={busy} onClick={() => void check()}>
        {busy ? "Checking Codex…" : "Check Codex connection"}
      </button>
      {connection?.host?.executionAvailable &&
        auth?.status === "authenticated" && (
          <button
            className="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await studioRequest("/codex/config", {
                  enabled: !connection.enabled,
                });
                await check();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {connection.enabled
              ? "Disable Codex execution"
              : "Enable approved Codex tasks"}
          </button>
        )}
      <p className="subtle">
        Hosted execution has not yet been verified with your account. Each task
        requires approval. Quota is not reported by the CLI.
      </p>
      {auth?.checkedAt && (
        <p className="subtle">
          Last checked: {new Date(auth.checkedAt).toLocaleString()}
        </p>
      )}
      <details className="compact-details">
        <summary>Setup & execution scope</summary>
        {container ? (
          <p>
            Run <code>npm run codex:login</code> once in Terminal and finish
            device sign-in in your browser. Docker saves this login in its
            private volume and keeps the connector running in the background.
          </p>
        ) : (
          <p>
            Run <code>codex login</code> in Terminal on your Mac, finish browser
            sign-in, then check the connection here. Keep{" "}
            <code>npm run host:bridge</code> running.
          </p>
        )}
        <p>
          {container
            ? "Docker restarts the connector automatically. "
            : "Restart the host bridge after updating Zarduk. "}
          Enable the connector, then submit a CLOUD task and approve its
          read-only execution in Tasks. Workspace editing still uses the manual
          handoff. Connection checks and enabling this connector make no model
          request; credentials stay in the selected connector.
        </p>
      </details>
    </section>
  );
}
