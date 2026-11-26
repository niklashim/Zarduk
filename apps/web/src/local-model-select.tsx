import { useState } from "react";
import type { Health } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";

export function LocalModelSelect({
  health,
  compact = false,
  onChanged,
  onError,
}: {
  health?: Health;
  compact?: boolean;
  onChanged: () => void | Promise<void>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <label
      className={
        compact ? "connection ollama-model-picker" : "world-model-select"
      }
      title="Default Ollama model for future local tasks and manager fallback. Explicit agent preferences are retained."
    >
      {compact ? (
        <span
          className={`dot ${health?.ollama.status === "online" && health.ollama.context?.status !== "unpinned" && health.ollama.context?.status !== "too_small" ? "green" : "amber"}`}
          title={contextSummary(health) || undefined}
        />
      ) : (
        <span>Default Ollama model</span>
      )}
      <select
        aria-label="Default Ollama model"
        value={health?.ollama.model || ""}
        disabled={busy || !health?.ollama.models.length}
        onChange={async (e) => {
          const model = e.target.value;
          setBusy(true);
          try {
            await studioRequest("/ollama/model", { model });
            await onChanged();
          } catch (e) {
            onError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {!health && <option value="">Checking Ollama…</option>}
        {health && !health.ollama.models.includes(health.ollama.model) && (
          <option value={health.ollama.model}>
            {health.ollama.model} · unavailable
          </option>
        )}
        {health?.ollama.models.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </label>
  );
}

const tokens = (n: number) => n.toLocaleString("en-US");

/** One-line explanation when OpenCode won't get the context it needs. */
export function contextSummary(health?: Health) {
  const c = health?.ollama.context;
  if (!c || c.status === "ok") return "";
  return c.status === "unpinned"
    ? `Zarduk couldn't pin a context window for ${c.model}, so OpenCode tasks run with Ollama's server default (usually ${tokens(4096)} tokens) instead of ${tokens(c.required)}. Long prompts get cut off, which stalls tasks until they time out.`
    : `${c.model} is pinned to ${tokens(c.pinned!)} tokens, but tasks need ${tokens(c.required)}. Long prompts get cut off, which stalls tasks until they time out.`;
}

/** Context and GPU-offload diagnostics for the Local LLM setup card. */
export function LocalContextNotice({ health }: { health?: Health }) {
  const c = health?.ollama.context;
  if (!c) return null;
  const summary = contextSummary(health);
  const offloaded = c.gpuPercent !== undefined && c.gpuPercent < 100;
  const restarting = health?.opencode.restartPending;
  const runsAs =
    c.model !== health?.ollama.model ? ` · runs as ${c.model}` : "";
  if (!summary && !offloaded)
    return (
      <p className="subtle">
        Context window: {tokens(c.pinned!)} tokens (needs {tokens(c.required)})
        {runsAs}
        {c.gpuPercent === 100 ? " · fully on GPU" : ""}.
        {restarting && " The OpenCode worker is restarting to register it."}
      </p>
    );
  return (
    <div className="context-notice" role="alert">
      {summary && <p>{summary}</p>}
      {offloaded && (
        <p>
          Only {c.gpuPercent}% of {c.model} fits on the GPU; the rest runs on
          the CPU and is much slower. Choose a smaller model or context.
        </p>
      )}
      {summary && (
        <p>
          Studio pins the context automatically when it starts or when you
          choose a model. Check that Ollama is running and up to date, then
          select the model again or run <code>npm run docker:up</code>.
        </p>
      )}
      <p>
        To size the model, context and timeouts for this computer, run{" "}
        <code>npm run doctor -- --apply</code> in the project folder, then{" "}
        <code>npm run docker:up</code>.
      </p>
    </div>
  );
}
