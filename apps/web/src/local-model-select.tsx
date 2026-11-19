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
          className={`dot ${health?.ollama.status === "online" ? "green" : "amber"}`}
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
