// Pure helpers for `npm run doctor`: size a local Ollama setup to the host.
// No I/O here so the recommendations can be unit-tested.

export const GiB = 1024 ** 3;
// OpenCode's first request is ~3.3K tokens (tools ~2.1K, system ~0.5K; see
// npm run measure:context) and grows with every file read, plus ~2K for the
// reply. 8K works for small tasks; 16K is the comfortable minimum we size for.
export const MIN_CODING_CONTEXT = 16384;
const CONTEXT_STEPS = [32768, 24576, 16384, 12288, 8192];
// Studio + OpenCode worker containers (worker mem_limit is 2 GiB).
const STUDIO_RESERVE = 3 * GiB;
const OS_RESERVE = 4 * GiB;

/** Memory Ollama can use for weights + KV cache without starving the host. */
export function memoryBudget(hw) {
  if (hw.appleSilicon) {
    // macOS lets the GPU wire about 2/3 of unified memory (3/4 above 36 GB).
    const share = hw.memoryBytes > 36 * GiB ? 0.75 : 0.67;
    return {
      kind: "unified",
      bytes: Math.max(
        0,
        Math.min(
          hw.memoryBytes * share,
          hw.memoryBytes - STUDIO_RESERVE - OS_RESERVE,
        ),
      ),
    };
  }
  const vram = Math.max(0, ...(hw.gpus || []).map((g) => g.vramBytes || 0));
  if (vram >= 4 * GiB)
    return { kind: "gpu", bytes: Math.max(0, vram * 0.9 - 0.5 * GiB) };
  return {
    kind: "cpu",
    bytes: Math.max(
      0,
      Math.min(
        hw.memoryBytes * 0.5,
        hw.memoryBytes - STUDIO_RESERVE - OS_RESERVE,
      ),
    ),
  };
}

/** Facts about one installed model from /api/tags + /api/show. */
export function describeModel(tag, show = {}) {
  const info = show.model_info || {};
  const arch = info["general.architecture"];
  const get = (key) => {
    const value = info[`${arch}.${key}`];
    return Array.isArray(value) ? Math.max(...value) : Number(value) || 0;
  };
  const layers = get("block_count");
  const embedding = get("embedding_length");
  const heads = get("attention.head_count");
  const kvHeads = get("attention.head_count_kv");
  const keyLength =
    get("attention.key_length") || (heads ? embedding / heads : 0);
  const valueLength = get("attention.value_length") || keyLength;
  let kvBytesPerToken;
  if (layers && kvHeads && keyLength)
    kvBytesPerToken = layers * kvHeads * (keyLength + valueLength) * 2;
  else if (layers && embedding)
    // Unknown head layout: assume 4:1 grouped-query attention at f16.
    kvBytesPerToken = (layers * embedding * 2 * 2) / 4;
  else kvBytesPerToken = 128 * 1024;
  const configured =
    typeof show.parameters === "string"
      ? Number(show.parameters.match(/\bnum_ctx\s+(\d+)/)?.[1]) || undefined
      : undefined;
  const capabilities = tag.capabilities || show.capabilities || [];
  return {
    name: tag.name,
    sizeBytes: tag.size || 0,
    kvBytesPerToken,
    trainedContext: get("context_length") || undefined,
    configuredContext: configured,
    tools: capabilities.includes("tools"),
    embedding: capabilities.includes("embedding"),
  };
}

export function estimateBytes(model, context, kvQuantized = false) {
  // Weights + KV cache + ~10% runtime overhead (graph, buffers).
  const kv = model.kvBytesPerToken * context * (kvQuantized ? 0.5 : 1);
  return Math.round((model.sizeBytes + kv) * 1.1);
}

/** Largest sensible context that fits, or 0 when even 8K does not. */
export function fitContext(model, budgetBytes, { cap = 32768 } = {}) {
  for (const context of CONTEXT_STEPS) {
    if (context > cap) continue;
    if (model.trainedContext && context > model.trainedContext) continue;
    if (estimateBytes(model, context, true) <= budgetBytes) return context;
  }
  return 0;
}

/** `qwen3.5:4b` + 16384 → `qwen3.5:4b-16k`; `llama3` → `llama3:16k`. */
export function contextVariantName(model, context) {
  const k = `${Math.round(context / 1024)}k`;
  const [name, tag] = model.split(":");
  if (!tag || tag === "latest") return `${name}:${k}`;
  if (tag.endsWith(`-${k}`) || tag === k) return model;
  return `${name}:${tag}-${k}`;
}

const sameModel = (a, b) =>
  a === b || a === `${b}:latest` || `${a}:latest` === b;

/**
 * Pick a model + context for this machine.
 * @param {{hardware: object, models: ReturnType<typeof describeModel>[], current?: string}} input
 */
export function recommendSetup({ hardware, models, current }) {
  const budget = memoryBudget(hardware);
  const cap = budget.kind === "cpu" ? MIN_CODING_CONTEXT : 32768;
  const candidates = models
    .filter((m) => m.tools && !m.embedding && m.sizeBytes > 0)
    .map((m) => {
      const context = fitContext(m, budget.bytes, { cap });
      return {
        ...m,
        context,
        fits: context >= MIN_CODING_CONTEXT,
        estimatedBytes: estimateBytes(m, context || MIN_CODING_CONTEXT, true),
      };
    });
  const fitting = candidates.filter((c) => c.fits);
  // GPUs: bigger fitting models are smarter. CPU-only: smaller is the only way
  // to keep tasks inside their time limit.
  fitting.sort((a, b) =>
    budget.kind === "cpu"
      ? a.sizeBytes - b.sizeBytes
      : b.sizeBytes - a.sizeBytes,
  );
  const currentFit = fitting.find((c) => current && sameModel(c.name, current));
  // Keep the model the user already chose when it fits; suggest upgrades only.
  const chosen = currentFit || fitting[0];
  const warnings = [];
  if (budget.kind === "cpu")
    warnings.push(
      "No supported GPU detected. Local tasks run on the CPU and will be slow; keep models at 4B parameters or smaller and expect several minutes per task.",
    );
  const currentModel = candidates.find(
    (c) => current && sameModel(c.name, current),
  );
  if (current && !currentModel)
    warnings.push(
      models.some((m) => sameModel(m.name, current))
        ? `${current} does not report tool support, so OpenCode cannot use it for tasks.`
        : `${current} is not installed in Ollama.`,
    );
  else if (currentModel && !currentModel.fits)
    warnings.push(
      `${current} needs about ${formatBytes(currentModel.estimatedBytes)} at a ${MIN_CODING_CONTEXT.toLocaleString("en-US")}-token context, more than the ~${formatBytes(budget.bytes)} available. Expect CPU offload, swapping and timeouts.`,
    );
  if (!chosen)
    return {
      budget,
      candidates,
      warnings: [
        ...warnings,
        `No installed tool-capable model fits ${formatBytes(budget.bytes)} at ${MIN_CODING_CONTEXT.toLocaleString("en-US")} tokens. Pull a smaller one, for example: ollama pull qwen3.5:4b`,
      ],
    };
  const larger =
    budget.kind !== "cpu" && currentFit
      ? fitting.find((c) => c.sizeBytes > currentFit.sizeBytes * 1.5)
      : undefined;
  const context = chosen.context;
  const needsVariant = (chosen.configuredContext || 0) < context;
  const output = context >= 32768 ? 4096 : 2048;
  // Two models: a clearly smaller one for the Project Manager (routing, plans,
  // reviews, chat) when both fit in memory at once; otherwise Ollama would swap
  // them in and out, which is slower than sharing one model.
  const chosenBytes = estimateBytes(chosen, context, true);
  const manager =
    budget.kind === "cpu"
      ? undefined
      : candidates
          .filter(
            (c) =>
              c.name !== chosen.name &&
              c.sizeBytes > 0 &&
              c.sizeBytes <= chosen.sizeBytes * 0.6 &&
              chosenBytes + estimateBytes(c, MIN_CODING_CONTEXT, true) <=
                budget.bytes,
          )
          .sort((a, b) => b.sizeBytes - a.sizeBytes)[0];
  return {
    budget,
    candidates,
    warnings,
    alternative: larger?.name,
    choice: {
      baseModel: chosen.name,
      model: needsVariant
        ? contextVariantName(chosen.name, context)
        : chosen.name,
      needsVariant,
      context,
      output,
      estimatedBytes: chosenBytes,
      ...(manager
        ? {
            managerModel: manager.name,
            combinedBytes:
              chosenBytes + estimateBytes(manager, MIN_CODING_CONTEXT, true),
          }
        : {}),
    },
    // Studio pins CODING_CONTEXT itself by running the variant, so .env names
    // the base model and the pickers keep showing it.
    env: {
      OLLAMA_MODEL: manager?.name ?? chosen.name,
      OPENCODE_MODEL: chosen.name,
      CODING_CONTEXT: String(context),
      CODING_OUTPUT: String(output),
      // How much memory Zarduk lets loaded local models use at once.
      LOCAL_MEMORY_BUDGET_GB: String(
        Math.max(4, Math.floor(budget.bytes / GiB)),
      ),
      ...defaultTimeouts(budget.kind),
    },
    ollamaEnv: {
      // Pinned here too so models without a Modelfile num_ctx get enough room.
      OLLAMA_CONTEXT_LENGTH: String(context),
      // Each parallel slot reserves a full context window of KV cache.
      OLLAMA_NUM_PARALLEL: "1",
      // Two models only stay loaded together if both fit.
      OLLAMA_MAX_LOADED_MODELS: manager || budget.bytes >= 24 * GiB ? "2" : "1",
      // Avoid reloading the model between a manager call and a coding run.
      OLLAMA_KEEP_ALIVE: "30m",
      OLLAMA_FLASH_ATTENTION: "1",
      OLLAMA_KV_CACHE_TYPE: "q8_0",
    },
  };
}

function defaultTimeouts(kind) {
  return kind === "cpu"
    ? { TASK_TIMEOUT_MS: "1800000", MANAGER_TIMEOUT_MS: "600000" }
    : { TASK_TIMEOUT_MS: "900000", MANAGER_TIMEOUT_MS: "300000" };
}

const roundMinute = (ms) => Math.ceil(ms / 60000) * 60000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Size timeouts from measured throughput (tokens/second). */
export function timeoutsFromSpeed({ promptTps, genTps, context, output }) {
  if (!(promptTps > 0) || !(genTps > 0)) return undefined;
  // First prefill covers OpenCode's prompt + tools + files; each later step
  // re-reads only new tokens (prompt cache) and writes part of an answer.
  const firstPrefill = (context * 0.6) / promptTps;
  const perStep = 2500 / promptTps + (output * 0.4) / genTps;
  const task = (firstPrefill + 12 * perStep) * 1.5 * 1000;
  const manager = (8192 / promptTps + 2048 / genTps) * 1.5 * 1000;
  return {
    TASK_TIMEOUT_MS: String(clamp(roundMinute(task), 600000, 3600000)),
    MANAGER_TIMEOUT_MS: String(clamp(roundMinute(manager), 240000, 1800000)),
  };
}

/** Update KEY=value lines in a .env file, appending missing keys. */
export function mergeEnv(text, updates) {
  const lines = text ? text.replace(/\n$/, "").split("\n") : [];
  const pending = new Map(Object.entries(updates));
  const out = lines.map((line) => {
    const key = line.match(/^\s*([A-Z0-9_]+)\s*=/)?.[1];
    if (!key || !pending.has(key)) return line;
    const value = pending.get(key);
    pending.delete(key);
    return `${key}=${value}`;
  });
  if (pending.size) {
    if (out.length && out.at(-1) !== "") out.push("");
    out.push("# Local model setup (npm run doctor)");
    for (const [key, value] of pending) out.push(`${key}=${value}`);
  }
  return out.join("\n") + "\n";
}

/** Shell steps to set Ollama server variables on this platform. */
export function ollamaEnvInstructions(platform, env) {
  const entries = Object.entries(env);
  if (platform === "darwin")
    return [
      "Ollama app (menu bar): set the variables, then quit and reopen Ollama.",
      ...entries.map(([k, v]) => `  launchctl setenv ${k} ${v}`),
      "  (launchctl settings reset at reboot; rerun them or add them to a login script.)",
      "Or, if you run `ollama serve` yourself:",
      `  ${entries.map(([k, v]) => `${k}=${v}`).join(" ")} ollama serve`,
    ];
  if (platform === "win32")
    return [
      "PowerShell: set the variables, then quit Ollama from the tray and start it again.",
      ...entries.map(([k, v]) => `  setx ${k} ${v}`),
    ];
  return [
    "systemd: run `sudo systemctl edit ollama.service` and add:",
    "  [Service]",
    ...entries.map(([k, v]) => `  Environment="${k}=${v}"`),
    "then: sudo systemctl daemon-reload && sudo systemctl restart ollama",
    "Or, if you run `ollama serve` yourself:",
    `  ${entries.map(([k, v]) => `${k}=${v}`).join(" ")} ollama serve`,
  ];
}

export function formatBytes(bytes) {
  return `${(bytes / GiB).toFixed(bytes >= 10 * GiB ? 0 : 1)} GB`;
}
