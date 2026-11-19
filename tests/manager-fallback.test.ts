import { expect, it, vi } from "vitest";
import {
  generateManager,
  ollamaManager,
} from "../apps/server/src/manager-generation.js";
const free = {
  id: "free",
  providerID: "opencode",
  enabled: true,
  status: "active",
  cost: [{ input: 0, output: 0 }],
};
const local = { id: "qwen", providerID: "ollama", enabled: true };
const options = () => ({
  models: [free, local],
  selected: "free",
  localModel: "qwen",
  localFallback: true,
  cooldown: { until: Date.now() + 60000, error: "quota" },
  hosted: vi.fn(async () => "hosted"),
  local: vi.fn(async () => ({
    text: "local response",
    usage: { inputTokens: 12, outputTokens: 3 },
  })),
  saveCooldown: vi.fn(),
});

it("authorized cached-quota fallback skips the hosted call and reports the real local model/usage", async () => {
  const o = options();
  const r = await generateManager(o);
  expect(o.hosted).not.toHaveBeenCalled();
  expect(o.local).toHaveBeenCalledExactlyOnceWith("qwen");
  expect(r).toMatchObject({
    model: "ollama/qwen",
    inference: "local",
    usage: { inputTokens: 12, outputTokens: 3 },
  });
  expect(r.fallback).toContain("approvals are unchanged");
});
it("a new 429 is persisted and makes exactly one local attempt, with no hosted retry", async () => {
  const o = options();
  o.cooldown.until = 0;
  o.hosted.mockRejectedValue(
    Object.assign(Error("quota"), {
      status: 429,
      detail: { retryAfterMs: 120000 },
    }),
  );
  const r = await generateManager(o);
  expect(r.inference).toBe("local");
  expect(o.hosted).toHaveBeenCalledTimes(1);
  expect(o.local).toHaveBeenCalledTimes(1);
  expect(o.saveCooldown.mock.calls[0][0].until).toBeGreaterThan(
    Date.now() + 110000,
  );
});
it("opt-out, unavailable local models, paid choices and non-quota errors never substitute another provider", async () => {
  const o = options();
  await expect(generateManager({ ...o, localFallback: false })).rejects.toThrow(
    /No local or paid fallback/,
  );
  await expect(generateManager({ ...o, models: [free] })).rejects.toThrow(
    /fallback is unavailable/,
  );
  await expect(
    generateManager({
      ...o,
      models: [{ ...free, cost: [{ input: 1, output: 2 }] }, local],
    }),
  ).rejects.toThrow(/unavailable/);
  o.cooldown.until = 0;
  o.hosted.mockRejectedValue(
    Object.assign(Error("service unavailable"), { status: 503 }),
  );
  await expect(generateManager(o)).rejects.toThrow(/service unavailable/);
  expect(o.local).not.toHaveBeenCalled();
});
it("a failing local fallback returns an honest failure without any hosted retry", async () => {
  const o = options();
  o.local.mockRejectedValue(Error("connection refused"));
  await expect(generateManager(o)).rejects.toThrow(
    /Ollama manager failed.*No task or paid fallback/,
  );
  expect(o.local).toHaveBeenCalledTimes(1);
  expect(o.hosted).not.toHaveBeenCalled();
});
it("direct Ollama management keeps full instructions, sizes bounded context and reports actual tokens", async () => {
  const prompt = "x".repeat(90000) + "FINAL_SPECIALTY";
  const messages = [
    { role: "system" as const, content: prompt },
    {
      role: "user" as const,
      content: "Choose a specialist; do not execute work.",
    },
  ];
  const calls: { url: string; body: any }[] = [];
  const fetcher = (async (url: any, init: any) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return Response.json(
      String(url).endsWith("/show")
        ? { model_info: { "qwen.context_length": 262144 } }
        : {
            done: true,
            done_reason: "stop",
            message: { content: '{"agentId":"artist"}' },
            prompt_eval_count: 23000,
            eval_count: 14,
          },
    );
  }) as typeof fetch;
  const r = await ollamaManager(
    {
      url: "http://ollama",
      model: "qwen",
      prompt: "Routing request",
      messages,
      format: { type: "object" },
      signal: new AbortController().signal,
      context: 4096,
    },
    fetcher,
  );
  expect(calls[1].body.messages[0].content).toBe(prompt);
  expect(calls[1].body.messages).toEqual(messages);
  expect(calls[1].body.options.num_ctx).toBeGreaterThan(30000);
  expect(calls[1].body.options.num_ctx).toBeLessThanOrEqual(65536);
  expect(calls[1].body).toMatchObject({
    think: false,
    stream: false,
    model: "qwen",
    format: { type: "object" },
  });
  expect(r.usage).toEqual({ inputTokens: 23000, outputTokens: 14 });
});
it("context overflow, unavailable models and incomplete Ollama output fail before any task can execute", async () => {
  const input = {
    url: "http://ollama",
    model: "qwen",
    prompt: "x".repeat(210000),
    signal: new AbortController().signal,
    context: 4096,
  };
  const fetcher = vi.fn() as unknown as typeof fetch;
  await expect(ollamaManager(input, fetcher)).rejects.toThrow(/context limit/);
  expect(fetcher).not.toHaveBeenCalled();
  const limited = (async () =>
    Response.json({
      model_info: { "qwen.context_length": 4096 },
    })) as typeof fetch;
  await expect(
    ollamaManager({ ...input, prompt: "x".repeat(30000) }, limited),
  ).rejects.toThrow(/reported context/);
  const incomplete = (async (url: any) =>
    Response.json(
      String(url).endsWith("/show")
        ? {}
        : {
            done: true,
            done_reason: "length",
            message: { content: "partial" },
          },
    )) as typeof fetch;
  await expect(
    ollamaManager({ ...input, prompt: "short" }, incomplete),
  ).rejects.toThrow(/incomplete/);
});
it("retains the model's configured 16K context for short manager requests", async () => {
  let context = 0;
  const fetcher = (async (url: any, init: any) => {
    if (String(url).endsWith("/show"))
      return Response.json({
        parameters: "num_ctx 16384",
        model_info: { "qwen.context_length": 262144 },
      });
    context = JSON.parse(init.body).options.num_ctx;
    return Response.json({ done: true, message: { content: "Complete" } });
  }) as typeof fetch;
  await ollamaManager(
    {
      url: "http://ollama",
      model: "qwen-16k",
      prompt: "Short manager request",
      signal: new AbortController().signal,
      context: 4096,
    },
    fetcher,
  );
  expect(context).toBe(16384);
});
