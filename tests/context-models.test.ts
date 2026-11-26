import { afterEach, beforeEach, expect, it } from "vitest";
import {
  contextVariantName,
  managedVariants,
  pinChatBody,
  pinContext,
  resetContextPins,
  runtimeModel,
} from "../apps/server/src/context-models.js";

type Call = { path: string; body: any };
function fakeOllama(
  models: Record<string, { parameters?: string; trained?: number }>,
  createStatus = 200,
) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body));
    calls.push({ path, body });
    if (path === "/api/show") {
      const m = models[body.model];
      if (!m) return new Response("{}", { status: 404 });
      return Response.json({
        parameters: m.parameters ?? "temperature 1",
        model_info: {
          "general.architecture": "x",
          "x.context_length": m.trained ?? 262144,
        },
      });
    }
    if (path === "/api/create") {
      if (createStatus === 200)
        models[body.model] = {
          parameters: `num_ctx ${body.parameters.num_ctx}`,
        };
      return new Response("{}", { status: createStatus });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

beforeEach(() => {
  resetContextPins();
  process.env.OLLAMA_PIN_CONTEXT = "true";
});
afterEach(() => {
  process.env.OLLAMA_PIN_CONTEXT = "false";
});

it("creates a context-pinned variant for an unpinned model and uses it everywhere", async () => {
  const { calls, fetcher } = fakeOllama({ "qwen3.5:4b": {} });
  const pin = await pinContext("qwen3.5:4b", { context: 16384, fetcher });
  expect(pin).toEqual({ name: "qwen3.5:4b-16k", context: 16384 });
  expect(calls.find((c) => c.path === "/api/create")?.body).toEqual({
    model: "qwen3.5:4b-16k",
    from: "qwen3.5:4b",
    parameters: { num_ctx: 16384 },
    stream: false,
  });
  expect(runtimeModel("qwen3.5:4b")).toBe("qwen3.5:4b-16k");
  // Manager calls share the same runner: same name, never a smaller window.
  expect(
    pinChatBody({
      model: "qwen3.5:4b",
      options: { num_ctx: 4096, num_predict: 256 },
    }),
  ).toEqual({
    model: "qwen3.5:4b-16k",
    options: { num_ctx: 16384, num_predict: 256 },
  });
  // Cached: no further Ollama calls.
  const before = calls.length;
  await pinContext("qwen3.5:4b", { context: 16384, fetcher });
  expect(calls.length).toBe(before);
});

it("keeps models that already pin enough context and reuses existing variants", async () => {
  const pinned = fakeOllama({ "own:16k": { parameters: "num_ctx 32768" } });
  expect(
    await pinContext("own:16k", { context: 16384, fetcher: pinned.fetcher }),
  ).toEqual({
    name: "own:16k",
    context: 32768,
  });
  expect(pinned.calls.some((c) => c.path === "/api/create")).toBe(false);

  const reuse = fakeOllama({
    llama3: {},
    "llama3:16k": { parameters: "num_ctx 16384" },
  });
  expect(
    (await pinContext("llama3", { context: 16384, fetcher: reuse.fetcher }))
      .name,
  ).toBe("llama3:16k");
  expect(reuse.calls.some((c) => c.path === "/api/create")).toBe(false);
});

it("caps the context at what the model was trained for", async () => {
  const { fetcher } = fakeOllama({ small: { trained: 8192 } });
  expect(await pinContext("small", { context: 16384, fetcher })).toEqual({
    name: "small:8k",
    context: 8192,
  });
});

it("falls back to the base model without caching when Ollama refuses", async () => {
  const { calls, fetcher } = fakeOllama({ m: {} }, 500);
  expect(await pinContext("m", { context: 16384, fetcher })).toEqual({
    name: "m",
    context: 0,
  });
  expect(runtimeModel("m")).toBe("m");
  await pinContext("m", { context: 16384, fetcher });
  expect(calls.filter((c) => c.path === "/api/create")).toHaveLength(2);
});

it("does nothing when pinning is disabled", async () => {
  process.env.OLLAMA_PIN_CONTEXT = "false";
  const { calls, fetcher } = fakeOllama({ m: {} });
  expect(await pinContext("m", { context: 16384, fetcher })).toEqual({
    name: "m",
    context: 0,
  });
  expect(calls).toHaveLength(0);
});

it("recognises Zarduk-managed variants so pickers can hide them", () => {
  expect(contextVariantName("qwen3.5:4b", 16384)).toBe("qwen3.5:4b-16k");
  expect([
    ...managedVariants(
      [
        "qwen3.5:4b",
        "qwen3.5:4b-16k",
        "llama3:latest",
        "llama3:16k",
        "qwen3.5-16k:latest",
      ],
      16384,
    ),
  ]).toEqual(["qwen3.5:4b-16k", "llama3:16k"]);
});
