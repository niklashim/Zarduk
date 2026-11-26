import { CheckCircle2, CircleAlert, LoaderCircle } from "lucide-react";
import type { Health } from "../../../packages/shared/src/types.js";

type Check = {
  id: string;
  ok: boolean;
  title: string;
  fix?: React.ReactNode;
};

/**
 * First-run help: what's missing for local agents to work, with the exact fix.
 * Renders nothing once everything is ready.
 */
export function SetupCheck({
  health,
  onOpenSettings,
  onRecheck,
}: {
  health?: Health;
  onOpenSettings: () => void;
  onRecheck: () => void;
}) {
  if (!health) return null;
  const o = health.ollama;
  const online = o.status !== "offline";
  const checks: Check[] = [
    {
      id: "ollama",
      ok: online,
      title: online ? "Ollama is running" : "Ollama isn't reachable",
      fix: (
        <>
          Install Ollama from{" "}
          <a
            href="https://ollama.com/download"
            target="_blank"
            rel="noreferrer"
          >
            ollama.com/download
          </a>{" "}
          and start it. If it runs elsewhere, set <code>OLLAMA_URL</code> in{" "}
          <code>.env</code> and run <code>npm run docker:up</code>.
          {o.error && <small className="subtle"> ({o.error})</small>}
        </>
      ),
    },
    {
      id: "models",
      ok: !online || o.models.length > 0,
      title: o.models.length
        ? `${o.models.length} local model${o.models.length === 1 ? "" : "s"} installed`
        : "No local models installed",
      fix: (
        <>
          Download one in a terminal: <code>ollama pull qwen3.5:4b</code> (about
          3 GB). Run <code>npm run doctor</code> in the project folder for a
          recommendation that fits this computer.
        </>
      ),
    },
    {
      id: "default",
      ok: !online || !o.models.length || o.status !== "missing_model",
      title:
        o.status === "missing_model"
          ? `The selected model “${o.model}” isn't installed`
          : `Using ${o.model}`,
      fix: (
        <>
          Pick an installed model in the header, or run{" "}
          <code>ollama pull {o.model}</code>.
        </>
      ),
    },
    {
      id: "context",
      ok: !o.context || o.context.status === "ok",
      title:
        !o.context || o.context.status === "ok"
          ? "Context window is set up"
          : "The model's context window is too small for tasks",
      fix: (
        <>
          Zarduk pins it automatically on start; if this stays, restart with{" "}
          <code>npm run docker:up</code>. Details in{" "}
          <button
            type="button"
            className="link-button"
            onClick={onOpenSettings}
          >
            Settings & Connectors → Local LLM
          </button>
          .
        </>
      ),
    },
    {
      id: "worker",
      ok: health.opencode.status === "online",
      title:
        health.opencode.status === "online"
          ? "OpenCode worker is running"
          : "The OpenCode worker isn't running",
      fix: (
        <>
          Start everything with <code>npm run docker:up</code>, then check{" "}
          <code>docker compose logs worker</code> if it stays offline.
          {health.opencode.error && (
            <small className="subtle"> ({health.opencode.error})</small>
          )}
        </>
      ),
    },
  ];
  // Model checks can't run while Ollama is unreachable: don't show them as
  // passed, just leave them out until it answers.
  const shown = online
    ? checks
    : checks.filter((c) => c.id === "ollama" || c.id === "worker");
  const problems = shown.filter((c) => !c.ok);
  if (!problems.length) return null;
  return (
    <section className="panel setup-check" aria-label="Setup check">
      <header className="panel-head">
        <h2>
          <CircleAlert size={16} /> Finish setting up local agents
        </h2>
        <button type="button" className="button small" onClick={onRecheck}>
          <LoaderCircle size={13} /> Check again
        </button>
      </header>
      <ul>
        {shown.map((c) => (
          <li key={c.id} className={c.ok ? "ok" : "todo"}>
            {c.ok ? (
              <CheckCircle2 size={15} aria-label="Done" />
            ) : (
              <CircleAlert size={15} aria-label="Needs attention" />
            )}
            <div>
              <strong>{c.title}</strong>
              {!c.ok && c.fix && <p>{c.fix}</p>}
            </div>
          </li>
        ))}
      </ul>
      <p className="subtle">
        Prefer the cloud? Connect Codex or Claude in Settings & Connectors and
        choose Cloud in the header.
      </p>
    </section>
  );
}
