import { z } from "zod";
import { config } from "./config.js";
import { requireModel } from "./models.js";
import { pinContext } from "./context-models.js";
import { gateway } from "./opencode-v2.js";
import type { Store } from "./store.js";

export async function selectLocalModel(store: Store, raw: unknown) {
  const { model } = z
    .object({ model: z.string().min(1).max(160) })
    .strict()
    .parse(raw);
  await requireModel(model);
  const pin = await pinContext(model);
  if (config.executionBackend === "opencode-v2")
    await gateway("/manager/settings", { localModel: model });
  store.saveSetting("local:defaultModel", model);
  config.ollamaModel = model;
  config.opencodeModel = model;
  store.event(
    null,
    "model.default_changed",
    `Default Ollama model: ${model}${pin.name !== model ? ` (runs as ${pin.name} with a ${pin.context.toLocaleString("en-US")}-token context)` : ""}. Future local tasks and manager fallback only; active tasks and explicit agent preferences retained.`,
  );
  return { model };
}

export function restoreLocalModel(store: Store) {
  const model = store.setting<string | null>("local:defaultModel", null);
  if (model) {
    config.ollamaModel = model;
    config.opencodeModel = model;
  }
}
