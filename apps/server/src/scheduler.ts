import { config } from "./config.js";
import type { Store } from "./store.js";
import type { Task } from "../../../packages/shared/src/types.js";
import { agentInstance, skillCompatibility, fail } from "./organization.js";
import {
  canEditFiles,
  mayChangeWorkspace,
} from "../../../packages/shared/src/organization.js";
import { contextVariantName, runtimeModel } from "./context-models.js";
import { sameModel } from "./models.js";
// Memory local models may use at once. `npm run doctor -- --apply` writes a
// value sized to this computer; 8 GB is the fallback.
const budgetGb = Number(process.env.LOCAL_MEMORY_BUDGET_GB);
export const defaultSchedulerPolicy = {
  concurrency: 1,
  localMemoryBudgetBytes:
    (Number.isFinite(budgetGb) && budgetGb > 0 ? budgetGb : 8) * 1024 ** 3,
  cloudTaskLimit: 0,
};
/** Prefix of the queue reason shown when other loaded models use the budget. */
export const MEMORY_WAIT = "Waiting for local model memory";
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
export function schedulerPolicy(store: Store) {
  return store.setting("scheduler:policy", defaultSchedulerPolicy);
}
const capabilityCache = new Map<
  string,
  { at: number; value: Promise<string[] | null> }
>();
export function modelCapabilities(model: string): Promise<string[] | null> {
  const key = config.ollamaUrl + "/" + model,
    old = capabilityCache.get(key);
  if (old && Date.now() - old.at < 60000) return old.value;
  const value = (async () => {
    try {
      const r = await fetch(config.ollamaUrl + "/api/show", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(3000),
      });
      if (!r.ok) return null;
      const data = await r.json();
      return Array.isArray(data.capabilities)
        ? data.capabilities.filter((v: unknown) => typeof v === "string")
        : null;
    } catch {
      return null;
    }
  })();
  capabilityCache.set(key, { at: Date.now(), value });
  return value;
}
const cache = new WeakMap<
  Store,
  { at: number; value: Promise<Awaited<ReturnType<typeof schedulerResources>>> }
>();
function sharedResources(store: Store) {
  const old = cache.get(store);
  if (old && Date.now() - old.at < 2000) return old.value;
  const value = schedulerResources(store);
  cache.set(store, { at: Date.now(), value });
  return value;
}
export async function schedulerResources(store: Store) {
  const policy = schedulerPolicy(store);
  const [tags, ps] = await Promise.all([
    fetch(config.ollamaUrl + "/api/tags", {
      signal: AbortSignal.timeout(3000),
    }),
    fetch(config.ollamaUrl + "/api/ps", { signal: AbortSignal.timeout(3000) }),
  ]);
  if (!tags.ok || !ps.ok) throw Error("Ollama inventory unavailable");
  const inventory = await tags.json(),
    loaded = await ps.json();
  return {
    policy,
    models: (inventory.models || []) as { name: string; size?: number }[],
    loaded: (loaded.models || []) as {
      name: string;
      size_vram?: number;
      size?: number;
    }[],
    scope:
      "Ollama-reported allocations; budget is owner policy, not a host free-memory measurement",
    active: store
      .tasksInStates("connecting", "running", "validating")
      .reverse()
      .map((t) => ({
        id: t.id,
        departmentId: t.departmentId || "game",
        agentInstanceId: t.agentInstanceId || t.agentId,
        provider: t.provider,
        model: t.model,
      })),
  };
}
export async function admission(
  store: Store,
  task: Task,
): Promise<string | null> {
  if (!config.projects.some((p) => p.id === task.projectId))
    fail(
      "This task belongs to an archived workspace. Create a new task in an active workspace.",
      409,
    );
  if (
    !config.legacyGodot &&
    (task.executionTool === "godot" || task.validateAfter)
  )
    fail("Engine-specific validation is archived and unavailable", 409);
  if (!task.assignment) return null; // Legacy queue remains compatible; worker still validates it.
  const { instance: a } = agentInstance(store, task.assignment.instanceId);
  if (!a.permissions.projectIds.includes(task.projectId))
    fail("Workspace authorization was revoked", 403);
  if (
    (!task.assignment.readOnly && !mayChangeWorkspace(a.permissions)) ||
    (canEditFiles(task.assignment.permissions) && !canEditFiles(a.permissions))
  )
    fail(
      "Workspace edit permission was revoked; create a reviewed read-only task",
      403,
    );
  if (
    task.assignment.permissions.tools === "project" &&
    a.permissions.tools !== "project"
  )
    fail("Project tool access was revoked; review a new task", 403);
  const issues = skillCompatibility(store, {
    ...a,
    executionTool: task.executionTool || a.executionTool,
  });
  if (issues.length) fail(issues.join("; "), 409);
  const policy = schedulerPolicy(store);
  if (task.provider === "cloud") {
    if (!store.setting("codex:enabled", false) || policy.cloudTaskLimit < 1)
      return "Codex connector is disabled";
    if (
      task.approvalDecision !== "approved_execution" ||
      !task.approvedAt ||
      (config.executionBackend !== "opencode-v2" &&
        task.assignment.readOnly !== true) ||
      (!task.assignment.readOnly && !task.checkpoint)
    )
      fail("Explicit read-only cloud execution approval required", 403);
    return null;
  }
  if (task.executionTool === "godot") return null;
  let r: Awaited<ReturnType<typeof schedulerResources>>;
  try {
    r = await sharedResources(store);
  } catch {
    return "Waiting for shared Ollama service; no fallback attempted";
  }
  const model = r.models.find((m) => sameModel(m.name, task.model));
  if (!model)
    return `Waiting: local model ${task.model} is unavailable; no download attempted`;
  // Runs use the context-pinned variant, which shares the base model's
  // weights: a loaded variant is this task's allocation, not another model's.
  const names = new Set([
    task.model,
    runtimeModel(task.model),
    contextVariantName(
      task.model.replace(/:latest$/, ""),
      config.codingContext,
    ),
  ]);
  const loaded = r.loaded.find((m) => names.has(m.name));
  const candidate = loaded?.size_vram || loaded?.size || model.size;
  const otherModels = r.loaded.filter((m) => !names.has(m.name));
  const others = otherModels.reduce(
    (n, m) => n + (m.size_vram || m.size || 0),
    0,
  );
  // The limit keeps several models from loading at once. A model that is
  // bigger than the limit by itself still runs when nothing else is loaded,
  // otherwise it would wait forever.
  if (
    candidate &&
    others > 0 &&
    candidate + others > policy.localMemoryBudgetBytes
  )
    return `${MEMORY_WAIT}: this task needs about ${gb(candidate + others)} with the models already loaded (${otherModels.map((m) => `${m.name} ${gb(m.size_vram || m.size || 0)}`).join(", ") || "none"}), above the ${gb(policy.localMemoryBudgetBytes)} limit. Unload the other models, or raise the limit in Agents → Global queue & usage. Nothing was unloaded automatically.`;
  if (task.executionTool === "opencode") {
    const capabilities = await modelCapabilities(task.model);
    if (capabilities && !capabilities.includes("tools"))
      fail(
        `Model ${task.model} reports no tool-call capability; choose a tool-capable local model`,
        409,
      );
    try {
      const response = await fetch(config.workerUrl + "/health", {
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return "Waiting for shared OpenCode worker";
    } catch {
      return "Waiting for shared OpenCode worker";
    }
  }
  return null;
}

/**
 * Owner-requested: unload every loaded Ollama model this task doesn't use, so
 * a task waiting for memory can start. Returns the models unloaded.
 */
export async function unloadOtherModels(task: Task) {
  const keep = new Set([
    task.model,
    runtimeModel(task.model),
    contextVariantName(
      task.model.replace(/:latest$/, ""),
      config.codingContext,
    ),
  ]);
  const ps = await fetch(config.ollamaUrl + "/api/ps", {
    signal: AbortSignal.timeout(5000),
  }).then((r) => r.json());
  const unloaded: string[] = [];
  for (const m of (ps.models || []) as { name: string }[]) {
    if (keep.has(m.name)) continue;
    await fetch(config.ollamaUrl + "/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: m.name, keep_alive: 0 }),
      signal: AbortSignal.timeout(30000),
    });
    unloaded.push(m.name);
  }
  return unloaded;
}
