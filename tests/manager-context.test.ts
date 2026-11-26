import { expect, it } from "vitest";
import { ollamaManager } from "../apps/server/src/manager-generation.js";

// A manager call must ask for exactly the model's pinned window when its
// prompt fits, so it shares the runner the specialist already loaded instead
// of making Ollama reload the model at another size.
it("uses the pinned context for manager prompts that fit, and grows only when needed", async () => {
  const sent: any[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/show"))
      return Response.json({
        parameters: "num_ctx 16384",
        model_info: { "general.architecture": "x", "x.context_length": 262144 },
      });
    sent.push(JSON.parse(String(init.body)));
    return Response.json({
      done: true,
      done_reason: "stop",
      message: { content: "OK" },
    });
  }) as typeof fetch;
  const call = (prompt: string) =>
    ollamaManager(
      {
        url: "http://ollama",
        model: "m",
        prompt,
        signal: AbortSignal.timeout(5000),
        context: 4096,
      },
      fetcher,
    );
  await call("Route this request.");
  expect(sent[0].options.num_ctx).toBe(16384);
  await call("x".repeat(60000)); // ~20K tokens: has to grow
  expect(sent[1].options.num_ctx).toBeGreaterThan(16384);
});
