import { useState } from "react";
import { Cable, Cloud, HardDrive, Terminal } from "lucide-react";
import type {
  Health,
  StudioSettings,
} from "../../../packages/shared/src/types.js";
import { LocalModelSelect } from "./local-model-select.js";
import { CodexConnection } from "./codex-connection.js";
import { OpenCodeConnection } from "./opencode-connection.js";
import { studioRequest } from "./director.js";

const providers = [
  { name: "OpenCode", purpose: "Worker & manager routing", icon: Cable },
  { name: "Codex", purpose: "Approved cloud tasks", icon: Terminal },
  { name: "Claude", purpose: "Draft a task brief", icon: Cloud },
  { name: "Local LLM", purpose: "Ollama models", icon: HardDrive },
] as const;
type Provider = (typeof providers)[number]["name"];

function ClaudeConnection({
  settings,
  onDraft,
}: {
  settings: StudioSettings;
  onDraft: (brief: string) => void;
}) {
  const [prompt, setPrompt] = useState(""),
    [brief, setBrief] = useState(""),
    [busy, setBusy] = useState(""),
    [notice, setNotice] = useState("");
  async function call(generate: boolean) {
    setBusy(generate ? "draft" : "check");
    setNotice("");
    try {
      if (generate) {
        const result = await studioRequest<{ brief: string }>("/claude/brief", {
          prompt,
        });
        setBrief(result.brief);
      } else {
        const result = await studioRequest<{ model: string }>(
          "/claude/check",
          {},
        );
        setNotice("Model access verified for " + result.model + ".");
      }
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="codex-connection">
      <h3>Claude API</h3>
      <ol>
        <li>
          Choose a model ID available to your Anthropic API account.{" "}
          <a
            href="https://platform.claude.com/docs/en/about-claude/models/overview"
            target="_blank"
            rel="noreferrer"
          >
            Model guide
          </a>
        </li>
        <li>
          Set <code>ANTHROPIC_API_KEY</code> and <code>ANTHROPIC_MODEL</code> in
          the project's <code>.env</code>. For native development, export both
          variables before starting Studio.
        </li>
        <li>
          For Docker, run <code>docker compose up -d studio</code>, then check
          model access here.
        </li>
      </ol>
      <p>
        {settings.claudeConfigured
          ? "Configured model · " + settings.claudeModel
          : "Setup required"}
      </p>
      <button
        className="button"
        disabled={!settings.claudeConfigured || !!busy}
        onClick={() => void call(false)}
      >
        {busy === "check" ? "Checking…" : "Check model access"}
      </button>
      {settings.claudeConfigured && (
        <>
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
            Generating a brief sends this text to Anthropic and uses your API
            balance. You can edit the result before creating a task.
          </p>
          <button
            className="button primary"
            disabled={!!busy || !prompt.trim()}
            onClick={() => void call(true)}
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
        {providers.map(({ name, purpose, icon: Icon }) => (
          <button
            key={name}
            type="button"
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
