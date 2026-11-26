import { readFile } from "node:fs/promises";
import { config } from "./config.js";
import { pinChatBody } from "./context-models.js";

export async function gateway<T = any>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const token = (await readFile(config.workerTokenFile(), "utf8")).trim();
  const response = await fetch(config.workerUrl + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal:
      signal ||
      AbortSignal.timeout(
        // The gateway enforces managerTimeout itself; allow it to answer first.
        path === "/manager" ? config.managerTimeout + 10000 : 15000,
      ),
  });
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(Error(value.error || "OpenCode gateway unavailable"), {
      status: response.status,
    });
  return value;
}

// Normalize a completed OpenCode generation to the existing local stream reader.
// This is one real result, never simulated token streaming; usage is omitted when
// the OpenCode endpoint does not report it.
export async function managerResponse(
  payload: {
    model?: string;
    messages?: unknown[];
    format?: unknown;
    options?: { num_predict?: number };
  },
  signal?: AbortSignal,
  approvedManagerModel?: string,
  local = false,
) {
  const result = await gateway<{
    text: string;
    model: string;
    inference: string;
    fallback?: string;
    usage?: { inputTokens?: number; outputTokens?: number };
  }>(
    "/manager",
    {
      prompt: payload.format
        ? "Return JSON only matching this schema: " +
          JSON.stringify(payload.format)
        : "Answer the supplied conversation.",
      messages: payload.messages || [],
      localModel: payload.model,
      ...(local ? { model: "local" } : {}),
      format: payload.format,
      longResponse: (payload.options?.num_predict || 512) > 512,
      ...(approvedManagerModel ? { approvedManagerModel } : {}),
    },
    signal,
  );
  if (typeof result.text !== "string" || !result.text.trim())
    throw Error(
      "OpenCode manager returned no final text; no task was launched",
    );
  return new Response(
    JSON.stringify({
      message: {
        content: payload.format
          ? result.text
              .trim()
              .replace(/^```(?:json)?\s*/i, "")
              .replace(/\s*```$/, "")
          : result.text,
      },
      done: true,
      done_reason: "stop",
      model: result.model,
      managerInference: result.inference,
      managerFallback: result.fallback,
      prompt_eval_count: result.usage?.inputTokens,
      eval_count: result.usage?.outputTokens,
    }) + "\n",
    { headers: { "Content-Type": "application/x-ndjson" } },
  );
}

export function managerFetch(
  url: string,
  options: RequestInit,
  approvedManagerModel?: string,
  local = false,
) {
  if (config.executionBackend !== "opencode-v2")
    return fetch(url, {
      ...options,
      body: JSON.stringify(pinChatBody(JSON.parse(String(options.body)))),
    });
  return managerResponse(
    JSON.parse(String(options.body)),
    options.signal || undefined,
    approvedManagerModel,
    local,
  );
}
