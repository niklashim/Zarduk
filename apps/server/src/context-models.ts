import { config } from "./config.js";

// OpenCode reaches Ollama through its OpenAI-compatible /v1 API, which ignores
// per-request `num_ctx`. A model without `PARAMETER num_ctx` therefore runs at
// the Ollama server default (often 4,096 tokens) and silently loses the start
// of OpenCode's prompt. Zarduk pins the context by creating a variant
// (`qwen3.5:4b` → `qwen3.5:4b-16k`) that shares the base model's weights, then
// uses the variant everywhere so a single loaded runner serves every request.

export type ContextPin = { name: string; context: number };
const pins = new Map<string, ContextPin>();
const pending = new Map<string, Promise<ContextPin>>();

/** `qwen3.5:4b` + 16384 → `qwen3.5:4b-16k`; `llama3` → `llama3:16k`. */
export function contextVariantName(model: string, context: number) {
  const k = `${Math.round(context / 1024)}k`;
  const [name, tag] = model.split(":");
  if (!tag || tag === "latest") return `${name}:${k}`;
  if (tag === k || tag.endsWith(`-${k}`)) return model;
  return `${name}:${tag}-${k}`;
}

/** Variants Zarduk manages, so pickers can show only the base models. */
export function managedVariants(
  installed: string[],
  context = config.codingContext,
) {
  const names = new Set(installed);
  const hidden = new Set<string>();
  for (const base of installed) {
    const variant = contextVariantName(base.replace(/:latest$/, ""), context);
    if (variant !== base && names.has(variant)) hidden.add(variant);
  }
  return hidden;
}

export const pinningEnabled = () => process.env.OLLAMA_PIN_CONTEXT !== "false";

type Show = {
  parameters?: unknown;
  model_info?: Record<string, unknown>;
  capabilities?: string[];
};
const numCtx = (show: Show) =>
  typeof show.parameters === "string"
    ? Number(show.parameters.match(/\bnum_ctx\s+(\d+)/)?.[1]) || 0
    : 0;
const trained = (show: Show) =>
  Math.max(
    0,
    ...Object.entries(show.model_info || {})
      .filter(([key]) => key.endsWith(".context_length"))
      .map(([, n]) => Number(n) || 0),
  );

async function show(model: string, fetcher: typeof fetch) {
  const r = await fetcher(config.ollamaUrl + "/api/show", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
    signal: AbortSignal.timeout(5000),
  });
  return r.ok ? ((await r.json()) as Show) : undefined;
}

/**
 * Make sure `model` runs with at least `context` tokens through /v1. Returns
 * the model name to use. Never throws: on any Ollama error it falls back to
 * the base model (and retries next time) rather than blocking work.
 */
export async function pinContext(
  model: string,
  { context = config.codingContext, fetcher = fetch as typeof fetch } = {},
): Promise<ContextPin> {
  const cached = pins.get(model);
  if (cached && cached.context >= context) return cached;
  if (!pinningEnabled()) return { name: model, context: 0 };
  const key = `${model}@${context}`;
  let job = pending.get(key);
  if (!job) {
    job = (async (): Promise<ContextPin> => {
      try {
        const base = await show(model, fetcher);
        if (!base) return { name: model, context: 0 };
        const target = Math.min(context, trained(base) || context);
        const own = numCtx(base);
        if (own >= target)
          return remember(model, { name: model, context: own });
        const name = contextVariantName(model, target);
        const existing = await show(name, fetcher).catch(() => undefined);
        if (existing && numCtx(existing) >= target)
          return remember(model, { name, context: numCtx(existing) });
        const created = await fetcher(config.ollamaUrl + "/api/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: name,
            from: model,
            parameters: { num_ctx: target },
            stream: false,
          }),
          signal: AbortSignal.timeout(120000),
        });
        if (!created.ok)
          throw Error(`Ollama create ${name}: HTTP ${created.status}`);
        console.log(
          `Pinned ${model} to ${target.toLocaleString("en-US")} tokens as ${name}`,
        );
        return remember(model, { name, context: target });
      } catch (error) {
        console.error(
          `Could not pin a context window for ${model}: ${(error as Error).message}`,
        );
        return { name: model, context: 0 };
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, job);
  }
  return job;
}

function remember(model: string, pin: ContextPin) {
  pins.set(model, pin);
  if (pin.name !== model) pins.set(pin.name, pin);
  return pin;
}

/** Name to send to Ollama for `model` (its pinned variant once known). */
export function runtimeModel(model: string) {
  return pins.get(model)?.name ?? model;
}

/**
 * Rewrite a native /api/chat body to use the pinned variant at its pinned
 * context. Requesting a smaller num_ctx on the same model would make Ollama
 * reload it, and OpenCode's next /v1 call would reload it again.
 */
export function pinChatBody<T extends { model?: string; options?: object }>(
  body: T,
): T {
  if (!body.model) return body;
  const pin = pins.get(body.model);
  if (!pin) return body;
  const options = (body.options || {}) as { num_ctx?: number };
  return {
    ...body,
    model: pin.name,
    options: {
      ...options,
      num_ctx: Math.max(options.num_ctx || 0, pin.context),
    },
  };
}

/** Context window the pinned name was created with, if known. */
export function pinnedContext(model: string) {
  return pins.get(model)?.context || undefined;
}

/** Test hook. */
export function resetContextPins() {
  pins.clear();
  pending.clear();
}
