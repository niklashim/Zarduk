import { config } from "./config.js";
import type { Store } from "./store.js";
import { canonicalDev } from "../../../packages/shared/src/devs.js";
export async function installedModels(): Promise<string[]> {
  const response = await fetch(config.ollamaUrl + "/api/tags", {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw Object.assign(
      new Error(`Cannot discover Ollama models: HTTP ${response.status}`),
      { status: 503 },
    );
  const data = await response.json();
  return (data.models || []).map((m: { name: string }) => m.name);
}
export function devModel(store: Store, projectId: string, devId: string) {
  return (
    store.setting<string | null>(
      `model:${projectId}:${canonicalDev(devId)}`,
      null,
    ) || (devId === "dev_manager" ? config.ollamaModel : config.opencodeModel)
  );
}
export async function requireModel(model: string) {
  const models = await installedModels();
  if (!models.includes(model))
    throw Object.assign(
      new Error(
        `Local model '${model}' is not installed. Select an installed model; no download/fallback was attempted.`,
      ),
      { status: 409 },
    );
}
