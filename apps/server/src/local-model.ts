import { z } from "zod";
import { config } from "./config.js";
import { requireModel } from "./models.js";
import { pinContext } from "./context-models.js";
import { gateway } from "./opencode-v2.js";
import type { Store } from "./store.js";

/**
 * "both": one model for everything (the header picker).
 * "manager": the Project Manager's routing, planning and chat.
 * "specialists": the default for agents that run tasks.
 * Agents with their own preferred model keep it either way.
 */
export type ModelRole = "both" | "manager" | "specialists";

export async function selectLocalModel(store: Store, raw: unknown) {
  const { model, role } = z
    .object({
      model: z.string().min(1).max(160),
      role: z.enum(["both", "manager", "specialists"]).default("both"),
    })
    .strict()
    .parse(raw);
  await requireModel(model);
  const pin = await pinContext(model);
  const manager = role !== "specialists";
  const specialists = role !== "manager";
  if (config.executionBackend === "opencode-v2")
    // The worker registers (and pins) both with OpenCode and keeps the
    // manager's model for its own fallback.
    await gateway("/manager/settings", {
      localModel: manager ? model : config.ollamaModel,
      specialistModel: specialists ? model : config.opencodeModel,
    });
  if (manager) {
    store.saveSetting("local:managerModel", model);
    config.ollamaModel = model;
  }
  if (specialists) {
    store.saveSetting("local:specialistModel", model);
    config.opencodeModel = model;
  }
  const who =
    role === "both"
      ? "everything"
      : role === "manager"
        ? "the Project Manager"
        : "specialists";
  store.event(
    null,
    "model.default_changed",
    `Local model for ${who}: ${model}${pin.name !== model ? ` (runs as ${pin.name} with a ${pin.context.toLocaleString("en-US")}-token context)` : ""}. Active tasks and agents with their own model are unchanged.`,
  );
  return {
    model,
    role,
    managerModel: config.ollamaModel,
    specialistModel: config.opencodeModel,
  };
}

/** Saved choices win over environment defaults and the worker's copy. */
export function restoreLocalModel(store: Store) {
  const legacy = store.setting<string | null>("local:defaultModel", null);
  const manager =
    store.setting<string | null>("local:managerModel", null) || legacy;
  const specialists =
    store.setting<string | null>("local:specialistModel", null) || legacy;
  if (manager) config.ollamaModel = manager;
  if (specialists) config.opencodeModel = specialists;
}
