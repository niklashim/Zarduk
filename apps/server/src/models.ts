import { config } from "./config.js";
import type { Store } from "./store.js";
import type { Health } from "../../../packages/shared/src/types.js";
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
/** Ollama lists an untagged model as `name:latest`; both names are the same model. */
export const sameModel = (a: string, b: string) =>
  a === b || a === `${b}:latest` || `${a}:latest` === b;
export const hasModel = (installed: string[], model: string) =>
  installed.some((name) => sameModel(name, model));
export async function requireModel(model: string) {
  const models = await installedModels();
  if (!hasModel(models, model))
    throw Object.assign(
      new Error(
        `Local model '${model}' is not installed. Select an installed model; no download/fallback was attempted.`,
      ),
      { status: 409 },
    );
}

export type ContextCheck = NonNullable<Health["ollama"]["context"]>;
/**
 * OpenCode reaches Ollama through its OpenAI-compatible /v1 endpoint, which
 * ignores `num_ctx`. Unless the Modelfile pins one, the model loads with the
 * server default (usually 4,096 tokens) and long prompts are silently cut.
 */
export function contextCheck(
  model: string,
  required: number,
  show: { parameters?: unknown } | undefined,
  loaded: {
    name: string;
    context_length?: number;
    size?: number;
    size_vram?: number;
  }[],
): ContextCheck {
  const pinned =
    typeof show?.parameters === "string"
      ? Number(show.parameters.match(/\bnum_ctx\s+(\d+)/)?.[1]) || undefined
      : undefined;
  const running = loaded.find((m) => sameModel(m.name, model));
  const gpuPercent =
    running?.size && running.size > 0
      ? Math.round((100 * (running.size_vram || 0)) / running.size)
      : undefined;
  return {
    model,
    required,
    ...(pinned ? { pinned } : {}),
    ...(running?.context_length ? { loaded: running.context_length } : {}),
    ...(gpuPercent !== undefined ? { gpuPercent } : {}),
    status: !pinned ? "unpinned" : pinned < required ? "too_small" : "ok",
  };
}
