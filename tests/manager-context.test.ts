import { expect, it } from "vitest";
import { fitHistory } from "../apps/server/src/specialist-context.js";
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

it("streams a plain-text reply as it is generated and looks the model up once", async () => {
  const urls: string[] = [];
  const sent: any[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    urls.push(url);
    if (url.endsWith("/api/show"))
      return Response.json({ parameters: "num_ctx 16384" });
    sent.push(JSON.parse(String(init.body)));
    return new Response(
      [
        { message: { content: "Hel" } },
        { message: { content: "lo" } },
        {
          done: true,
          done_reason: "stop",
          prompt_eval_count: 9,
          eval_count: 2,
        },
      ]
        .map((chunk) => JSON.stringify(chunk) + "\n")
        .join(""),
    );
  }) as typeof fetch;
  const deltas: string[] = [];
  const call = () =>
    ollamaManager(
      {
        url: "http://ollama",
        model: "m",
        prompt: "Hi",
        signal: AbortSignal.timeout(5000),
        context: 4096,
        onText: (delta) => deltas.push(delta),
      },
      fetcher,
    );
  expect(await call()).toEqual({
    text: "Hello",
    usage: { inputTokens: 9, outputTokens: 2 },
  });
  expect(deltas).toEqual(["Hel", "lo"]);
  expect(sent[0]).toMatchObject({ stream: true, keep_alive: "30m" });
  await call();
  expect(urls.filter((url) => url.endsWith("/api/show"))).toHaveLength(1);
});

it("drops the oldest chat turns to stay inside a budget", () => {
  const turn = (content: string) => ({ role: "user", content });
  const history = [turn("a".repeat(500)), turn("b".repeat(500)), turn("c")];
  expect(fitHistory(history, 2000)).toEqual(history);
  expect(fitHistory(history, 600)).toEqual(history.slice(1));
  // A latest turn that is too long by itself is shortened, not dropped.
  const [only] = fitHistory([turn("d".repeat(5000))], 1000);
  expect(only.content).toHaveLength(1000);
});
