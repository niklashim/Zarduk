import { useEffect, useState } from "react";
import { Cable, Cloud, HardDrive, Terminal } from "lucide-react";
import type {
  Health,
  StudioSettings,
} from "../../../packages/shared/src/types.js";
import { LocalContextNotice, LocalModelSelect } from "./local-model-select.js";
import { CodexConnection } from "./codex-connection.js";
import { OpenCodeConnection } from "./opencode-connection.js";
import { studioRequest } from "./director.js";

const providers = [
  {
    name: "OpenCode",
    purpose: "Worker & manager routing",
    icon: Cable,
    tip: "The worker that runs agent tasks in Docker, and the free hosted manager models it can use.",
  },
  {
    name: "Codex",
    purpose: "Approved cloud tasks",
    icon: Terminal,
    tip: "Run approved tasks on your ChatGPT subscription through OpenCode (Cloud in the header).",
  },
  {
    name: "Claude",
    purpose: "Draft a task brief",
    icon: Cloud,
    tip: "Sign in with a Claude Console account (API billing) to turn rough ideas into clear task briefs.",
  },
  {
    name: "Local LLM",
    purpose: "Ollama models",
    icon: HardDrive,
    tip: "Your Ollama models: which one the manager and specialists use, and whether its context window fits.",
  },
] as const;
type Provider = (typeof providers)[number]["name"];

type ClaudeStatus = {
  claudeConfigured: boolean;
  claudeModel: string;
  claudeAuth: "api_key" | "console" | "none";
  login: { pending: boolean; url?: string };
};

function ClaudeConnection({
  settings,
  onDraft,
}: {
  settings: StudioSettings;
  onDraft: (brief: string) => void;
}) {
  const [status, setStatus] = useState<ClaudeStatus>({
    claudeConfigured: settings.claudeConfigured,
    claudeModel: settings.claudeModel,
    claudeAuth: settings.claudeAuth,
    login: { pending: false },
  });
  const [prompt, setPrompt] = useState(""),
    [brief, setBrief] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(""),
    [notice, setNotice] = useState("");
  const refresh = async () =>
    setStatus(await studioRequest<ClaudeStatus>("/claude/status"));
  useEffect(() => {
    void refresh().catch(() => undefined);
  }, []);
  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setNotice("");
    try {
      await action();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  const signedIn = status.claudeConfigured;
  const via =
    status.claudeAuth === "api_key"
      ? "API key from .env"
      : "Claude Console sign-in";
  return (
    <section className="codex-connection">
      <h3>Claude</h3>
      <p>
        {signedIn
          ? `Connected · ${via} · ${status.claudeModel}`
          : "Not connected"}
      </p>
      {!signedIn && !status.login.pending && (
        <>
          <ol>
            <li>
              Select <strong>Sign in with Claude</strong> and open the link in
              your browser.
            </li>
            <li>
              Sign in to your Claude Console account, approve access, then copy
              the code the page shows and paste it here.
            </li>
          </ol>
          <p className="subtle">
            This uses Anthropic API billing on your Console account. Claude Pro
            and Max subscriptions can't be used by other apps. From a terminal
            you can also run <code>npm run claude:login</code>, or set{" "}
            <code>ANTHROPIC_API_KEY</code> in <code>.env</code>.
          </p>
          <button
            className="button primary"
            disabled={!!busy}
            onClick={() =>
              void run("start", async () => {
                const { url } = await studioRequest<{ url: string }>(
                  "/claude/login/start",
                  {},
                );
                setStatus((s) => ({ ...s, login: { pending: true, url } }));
                window.open(url, "_blank", "noopener,noreferrer");
              })
            }
          >
            {busy === "start" ? "Starting…" : "Sign in with Claude"}
          </button>
        </>
      )}
      {status.login.pending && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run("code", async () => {
              await studioRequest("/claude/login/code", { code });
              setCode("");
              await refresh();
              setNotice("Signed in to Claude.");
            });
          }}
        >
          <p>
            Finish signing in at{" "}
            <a href={status.login.url} target="_blank" rel="noreferrer">
              the Claude Console
            </a>
            , then paste the code it shows.
          </p>
          <label>
            Code
            <input
              autoComplete="off"
              spellCheck={false}
              value={code}
              disabled={!!busy}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <button className="button primary" disabled={!!busy || !code.trim()}>
            {busy === "code" ? "Signing in…" : "Finish sign-in"}
          </button>{" "}
          <button
            type="button"
            className="button"
            disabled={!!busy}
            onClick={() =>
              void run("cancel", async () => {
                await studioRequest("/claude/login/cancel", {});
                await refresh();
              })
            }
          >
            Cancel
          </button>
        </form>
      )}
      {signedIn && (
        <>
          <button
            className="button"
            disabled={!!busy}
            onClick={() =>
              void run("check", async () => {
                const result = await studioRequest<{ model: string }>(
                  "/claude/check",
                  {},
                );
                setNotice("Model access verified for " + result.model + ".");
              })
            }
          >
            {busy === "check" ? "Checking…" : "Check connection"}
          </button>{" "}
          {status.claudeAuth === "console" && (
            <button
              className="button"
              disabled={!!busy}
              onClick={() =>
                void run("logout", async () => {
                  await studioRequest("/claude/logout", {});
                  await refresh();
                  setNotice("Signed out of Claude.");
                })
              }
            >
              Sign out
            </button>
          )}
          <label>
            Task idea
            <textarea
              maxLength={4000}
              value={prompt}
              disabled={!!busy}
              onChange={(e) => {
                setPrompt(e.target.value);
                setBrief("");
                setNotice("");
              }}
            />
          </label>
          <p className="subtle">
            Generating a brief sends this text to Anthropic and is billed to
            your Console account. You can edit the result before creating a
            task. Set <code>ANTHROPIC_MODEL</code> to use a model other than{" "}
            {status.claudeModel}.
          </p>
          <button
            className="button primary"
            disabled={!!busy || !prompt.trim()}
            onClick={() =>
              void run("draft", async () => {
                const result = await studioRequest<{ brief: string }>(
                  "/claude/brief",
                  { prompt },
                );
                setBrief(result.brief);
              })
            }
          >
            {busy === "draft" ? "Drafting…" : "Generate brief with Claude"}
          </button>
          {brief && (
            <>
              <pre className="run-output">{brief}</pre>
              <button className="button" onClick={() => onDraft(brief)}>
                Open in task editor
              </button>
            </>
          )}
        </>
      )}
      <p role="status">{notice}</p>
    </section>
  );
}
export function ConnectionGuides({
  settings,
  health,
  onChanged,
  onError,
  onDraft,
}: {
  settings: StudioSettings;
  health?: Health;
  onChanged: () => Promise<void>;
  onError: (s: string) => void;
  onDraft: (s: string) => void;
}) {
  const gateway = settings.executionBackend === "opencode-v2";
  const [selected, setSelected] = useState<Provider>(
    gateway ? "OpenCode" : "Codex",
  );
  return (
    <div className="detail-content connector-guides">
      <div
        className="connector-options"
        role="group"
        aria-label="Select a connection"
      >
        {providers.map(({ name, purpose, icon: Icon, tip }) => (
          <button
            key={name}
            type="button"
            data-tip={tip}
            aria-pressed={selected === name}
            onClick={() => setSelected(name)}
          >
            <Icon size={18} />
            <strong>{name}</strong>
            <small>{purpose}</small>
          </button>
        ))}
      </div>
      {selected === "OpenCode" && (
        <>
          <h3>Set up OpenCode</h3>
          <ol>
            <li>
              From the project directory, run <code>npm run docker:up</code> to
              start Studio and its OpenCode worker.
            </li>
            <li>
              Select Local in the header to use Ollama. For Cloud, select the
              Codex connector and connect your ChatGPT subscription.
            </li>
          </ol>
          <p className="subtle">
            {health?.opencode.error ||
              (health
                ? "Worker status · " + health.opencode.status
                : "Checking worker…")}
          </p>
        </>
      )}
      {selected === "Codex" && (
        <>
          <h3>Set up Codex</h3>
          {gateway ? (
            <ol>
              <li>Start sign-in below and complete it in your browser.</li>
              <li>
                Select Enable approved Codex tasks, then choose Cloud in the
                header. Review pending routing and execution requests in Tasks.
              </li>
            </ol>
          ) : (
            <p>
              Open setup &amp; execution scope below for the sign-in command for
              this installation.
            </p>
          )}
        </>
      )}
      {gateway ? (
        <div hidden={selected !== "Codex" && selected !== "OpenCode"}>
          <OpenCodeConnection codex={selected === "Codex"} />
        </div>
      ) : (
        selected === "Codex" && <CodexConnection />
      )}
      <div hidden={selected !== "Claude"}>
        <ClaudeConnection settings={settings} onDraft={onDraft} />
      </div>
      {selected === "Local LLM" && (
        <>
          <h3>Set up Ollama</h3>
          <ol>
            <li>
              Start Ollama on the host and run{" "}
              <code>
                ollama pull {health?.ollama.model || settings.ollamaModel}
              </code>{" "}
              to install the default model.
            </li>
            <li>
              Set <code>OLLAMA_URL</code> to an endpoint reachable from Studio
              and the worker. Recreate the containers after changing it.
            </li>
            <li>Check Ollama and choose an installed model for local work.</li>
          </ol>
          <LocalModelSelect
            health={health}
            onChanged={onChanged}
            onError={onError}
          />
          <details className="compact-details model-split">
            <summary>
              Use different models for the manager and specialists
            </summary>
            <p className="subtle">
              A small, fast model can route and review work while a larger one
              does the tasks. Both have to fit in memory together (run{" "}
              <code>npm run doctor</code> to check) or Ollama swaps them in and
              out, which is slow. Agents with their own model keep it.
            </p>
            <LocalModelSelect
              role="manager"
              health={health}
              onChanged={onChanged}
              onError={onError}
            />
            <LocalModelSelect
              role="specialists"
              health={health}
              onChanged={onChanged}
              onError={onError}
            />
          </details>
          <LocalContextNotice health={health} />
          <p role="status">
            {health?.ollama.error ||
              (health
                ? "Ollama status · " + health.ollama.status
                : "Checking Ollama…")}
          </p>
          <button className="button" onClick={() => void onChanged()}>
            Check Ollama
          </button>
        </>
      )}
    </div>
  );
}
