import { useState } from "react";
import type { AgentInstance } from "../../../packages/shared/src/organization.js";
import type { Health } from "../../../packages/shared/src/types.js";
import type { OpenCodeStatus } from "./opencode-connection.js";
import { studioRequest } from "./director.js";

export function AgentModelSelect({
  instance,
  executionMode,
  health,
  gateway,
  onChanged,
  onError,
}: {
  instance: AgentInstance;
  executionMode: "local" | "codex";
  health?: Health;
  gateway?: OpenCodeStatus;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const current = instance.preferredModel || "";
  return (
    <label className="world-model-select">
      <span>Local model</span>
      <select
        aria-label="Agent local model"
        value={current}
        disabled={busy}
        onChange={async (e) => {
          const value = e.target.value;
          setBusy(true);
          try {
            const org = await studioRequest<{ instances: AgentInstance[] }>(
              "/org",
            );
            const latest = org.instances.find((a) => a.id === instance.id);
            if (!latest || latest.removedAt)
              throw Error("Agent is unavailable");
            await studioRequest(`/org/instances/${instance.id}/configure`, {
              instance: {
                ...latest,
                preferredModel: value || null,
              },
              approveWorkspaceEdits: false,
            });
            onChanged();
          } catch (e) {
            onError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <option value="">
          Studio default · {health?.ollama.model || "Ollama"}
        </option>
        {health?.ollama.models.map((model) => (
          <option key={model}>{model}</option>
        ))}
      </select>
      <small>
        {executionMode === "local"
          ? "Local is selected in the header."
          : `Cloud is selected in the header · ${gateway?.subscriptionModel || "Connect your subscription in Connectors"}. This local model is used on a cloud usage limit.`}
      </small>
    </label>
  );
}
