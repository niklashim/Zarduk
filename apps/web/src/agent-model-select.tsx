import { useState } from "react";
import type { AgentInstance } from "../../../packages/shared/src/organization.js";
import type { Health } from "../../../packages/shared/src/types.js";
import type { OpenCodeStatus } from "./opencode-connection.js";
import { studioRequest } from "./director.js";

export function AgentModelSelect({
  instance,
  manager,
  health,
  gateway,
  onChanged,
  onError,
}: {
  instance: AgentInstance;
  manager: boolean;
  health?: Health;
  gateway?: OpenCodeStatus;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const current = (
    manager ? instance.managerCodex : instance.preferredProvider === "cloud"
  )
    ? "cloud"
    : instance.preferredModel
      ? `local:${instance.preferredModel}`
      : "default";
  const connectorDefault =
    gateway?.managerModel === "local"
      ? "Local Ollama"
      : gateway?.freeModels.find((model) => model.id === gateway.managerModel)
          ?.name || gateway?.managerModel;
  return (
    <label className="world-model-select">
      <span>
        {manager ? "Project Manager routing model" : "Model for new tasks"}
      </span>
      <select
        aria-label="Agent model"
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
                preferredModel: value.startsWith("local:")
                  ? value.slice(6)
                  : null,
                ...(manager
                  ? { managerCodex: value === "cloud" }
                  : {
                      preferredProvider: value === "cloud" ? "cloud" : "local",
                    }),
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
        <option value="default">
          {manager
            ? `Default from Connectors${connectorDefault ? ` · ${connectorDefault}` : ""}`
            : `Studio default Ollama · ${health?.ollama.model || "local model"}`}
        </option>
        <option
          value="cloud"
          disabled={!gateway?.connected || !gateway.subscriptionModel}
        >
          {manager ? "Codex routing & chat" : "Cloud"} ·{" "}
          {gateway?.subscriptionModel || "Codex unavailable"}
        </option>
        {health?.ollama.models.map((model) => (
          <option key={model} value={`local:${model}`}>
            {manager ? "Ollama / fallback" : "Ollama"} · {model}
          </option>
        ))}
      </select>
      <small>
        {manager
          ? "Chat uses the selected model. Selecting Codex uses your connected subscription for chat replies. Studio routing and epic reviews still ask for approval."
          : "Future tasks only. Header mode, routing policy and cloud approval still apply."}
      </small>
    </label>
  );
}
