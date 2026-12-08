import { managerSelection } from "./manager-policy.js";
import { runtimeModel } from "./context-models.js";
import { config } from "./config.js";
import { ndjson } from "./ndjson.js";

// Model details change only when a model is recreated, so one lookup serves a
// minute of manager calls. Keyed by fetcher so tests stay isolated.
const shown = new WeakMap<
  typeof fetch,
  Map<string, { at: number; details: any }>
>();

export async function generateManager(input: {
  models: any[];
  selected: string;
  localModel: string;
  localFallback: boolean;
  cooldown: { until: number; error: string };
  hosted: (model: string) => Promise<string>;
  local: (model: string) => Promise<{
    text: string;
    usage?: { inputTokens?: number; outputTokens?: number };
  }>;
  saveCooldown: (value: { until: number; error: string }) => void;
}): Promise<{
  text: string;
  model: string;
  inference: "local" | "cloud";
  free?: boolean;
  fallback?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}> {
  let cooldown = input.cooldown;
  let chosen = managerSelection(
    input.models,
    input.selected,
    input.localModel,
    cooldown,
    Date.now(),
    input.localFallback,
  );
  if (chosen.providerID !== "ollama") {
    try {
      const text = await input.hosted(chosen.id);
      if (!text?.trim())
        throw Error("Manager returned no final text; no task was launched");
      return {
        text,
        model: `opencode/${chosen.id}`,
        inference: "cloud",
        free: true,
      };
    } catch (e: any) {
      if (
        e.status !== 429 &&
        e.detail?.status !== 429 &&
        e.detail?.reason !== "rate_limit"
      )
        throw e;
      const retry = Number(e.detail?.retryAfterMs);
      cooldown = {
        until:
          Date.now() +
          (Number.isFinite(retry) ? Math.max(60000, retry) : 60000),
        error: "OpenCode free usage limit reached",
      };
      input.saveCooldown(cooldown);
      chosen = managerSelection(
        input.models,
        input.selected,
        input.localModel,
        cooldown,
        Date.now(),
        input.localFallback,
      );
    }
  }
  const fallback =
    input.selected !== "local"
      ? `Free manager rate limited until ${new Date(cooldown.until).toISOString()}; used local Ollama ${chosen.id}. Task execution provider and approvals are unchanged.`
      : undefined;
  try {
    const result = await input.local(chosen.id);
    if (!result.text?.trim())
      throw Error(
        "Ollama manager returned no final text; no task was launched",
      );
    return {
      ...result,
      model: `ollama/${chosen.id}`,
      inference: "local",
      fallback,
    };
  } catch (e: any) {
    throw Object.assign(
      Error(
        `${fallback ? "Free manager is rate limited. " : ""}Ollama manager failed: ${e.message}. No task or paid fallback was started.`,
      ),
      { status: 503 },
    );
  }
}

export async function ollamaManager(
  input: {
    url: string;
    model: string;
    prompt: string;
    messages?: { role: "system" | "user" | "assistant"; content: string }[];
    longResponse?: boolean;
    maxOutputTokens?: number;
    generationTimeoutMs?: number;
    format?: Record<string, unknown>;
    signal: AbortSignal;
    context: number;
    /** Receive the reply as it is generated (plain-text replies only). */
    onText?: (delta: string) => void;
  },
  fetcher: typeof fetch = fetch,
) {
  const output = input.maxOutputTokens ?? (input.longResponse ? 2048 : 512);
  // Share the pinned variant OpenCode uses, so one loaded runner serves both.
  const model = runtimeModel(input.model);
  const fullPrompt = input.messages?.length
    ? JSON.stringify(input.messages)
    : input.prompt;
  let context = Math.max(
    input.context,
    Math.ceil(
      (Buffer.byteLength(fullPrompt, "utf8") / 3 + output + 1024) / 4096,
    ) * 4096,
  );
  if (context > 65536)
    throw Error(
      "Room instructions exceed the 65,536-token local manager context limit; shorten profiles or use a smaller team",
    );
  let cache = shown.get(fetcher);
  if (!cache) shown.set(fetcher, (cache = new Map()));
  const cacheKey = `${input.url}/${model}`;
  let entry = cache.get(cacheKey);
  if (!entry || Date.now() - entry.at > 60000) {
    const info = await fetcher(input.url + "/api/show", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.any([input.signal, AbortSignal.timeout(5000)]),
    });
    if (!info.ok) throw Error(`Ollama model unavailable (HTTP ${info.status})`);
    entry = { at: Date.now(), details: await info.json() };
    cache.set(cacheKey, entry);
  }
  const details = entry.details;
  const configuredContext =
    typeof details.parameters === "string"
      ? Number(details.parameters.match(/\bnum_ctx\s+(\d+)/)?.[1])
      : 0;
  if (configuredContext > 0 && configuredContext <= 65536)
    context = Math.max(context, configuredContext);
  const limits = Object.entries(details.model_info || {})
    .filter(([key]) => key.endsWith(".context_length"))
    .map(([, n]) => Number(n))
    .filter((n) => n > 0);
  if (limits.length && context > Math.max(...limits))
    throw Error(
      "Room instructions exceed this model's reported context capacity",
    );
  const response = await fetcher(input.url + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.any([
      input.signal,
      AbortSignal.timeout(input.generationTimeoutMs ?? 180000),
    ]),
    body: JSON.stringify({
      model,
      stream: !!input.onText,
      think: false,
      keep_alive: config.ollamaKeepAlive,
      ...(input.format ? { format: input.format } : {}),
      messages: input.messages?.length
        ? input.messages
        : [{ role: "user", content: input.prompt }],
      options: { temperature: 0, num_ctx: context, num_predict: output },
    }),
  });
  if (!response.ok) throw Error(`Ollama HTTP ${response.status}`);
  let data: any;
  if (input.onText) {
    if (!response.body) throw Error("Ollama returned no stream");
    let text = "";
    for await (const chunk of ndjson(response.body)) {
      if (chunk.error) throw Error(chunk.error);
      const delta = chunk.message?.content || "";
      if (delta) {
        text += delta;
        input.onText(delta);
      }
      if (chunk.done) data = { ...chunk, message: { content: text } };
    }
    if (!data) throw Error("Ollama response was incomplete");
  } else data = await response.json();
  if (data.error) throw Error(data.error);
  if (data.done_reason === "length" && input.maxOutputTokens)
    throw Error(
      `Ollama reached the ${output.toLocaleString()}-token plan limit before finishing. Split the request into smaller plans.`,
    );
  if (!data.done || data.done_reason === "length")
    throw Error("Ollama response was incomplete");
  return {
    text: data.message?.content || "",
    usage: {
      inputTokens: data.prompt_eval_count,
      outputTokens: data.eval_count,
    },
  };
}
