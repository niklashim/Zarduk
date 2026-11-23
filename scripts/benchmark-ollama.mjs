import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";

const base = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const model = process.env.BENCH_MODEL || "qwen3.5:4b";
const output =
  process.env.BENCH_OUTPUT || "test-results/benchmarks/ollama.json";
const prompt =
  'Classify these five tasks. LOCAL means inference on this Mac; CLOUD means hosted inference, regardless of where files live. Dialogue and small reviews LOCAL. Complex multi-file bugs, procedural generation and navigation CLOUD. Return only JSON: {"routes":["LOCAL or CLOUD",...]}. Tasks: 1. Write five short product descriptions. 2. Review one function. 3. Repair a complex bug across authentication and billing services. 4. Design a multi-service data migration. 5. Rewrite a complex routing system across several modules.';
const tests = process.env.BENCH_CASES
  ? JSON.parse(process.env.BENCH_CASES)
  : [
      { name: "baseline-default", options: {} },
      ...[4096, 8192, 16384].flatMap((context) =>
        [0, 1].map((repeat) => ({
          name: `${context}-${repeat ? "warm" : "first"}`,
          think: false,
          options: { num_ctx: context, num_predict: 180, temperature: 0 },
        })),
      ),
    ];
const report = {
  date: new Date().toISOString(),
  model,
  hardware: {
    totalMemory: os.totalmem(),
    cpu: os.cpus()[0]?.model,
    arch: os.arch(),
  },
  tests: [],
};
await mkdir(dirname(output), { recursive: true });
const show = await fetch(base + "/api/show", {
  method: "POST",
  body: JSON.stringify({ model }),
});
report.modelInfo = await show.json();
for (const test of tests) {
  if (test.unloadBefore) {
    const start = performance.now();
    await fetch(base + "/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, keep_alive: 0, stream: false }),
      signal: AbortSignal.timeout(20000),
    });
    console.log(
      JSON.stringify({
        name: test.name,
        unloadMs: Math.round(performance.now() - start),
      }),
    );
  }
  const start = performance.now();
  const row = { ...test };
  let text = "";
  let thinking = "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 150000);
  try {
    const body = {
      model,
      messages: [{ role: "user", content: prompt }],
      stream: true,
      options: { num_predict: 180, ...test.options },
    };
    if (test.think !== undefined) body.think = test.think;
    const response = await fetch(base + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    row.headersMs = Math.round(performance.now() - start);
    row.status = response.status;
    if (!response.ok) throw Error((await response.text()).slice(0, 500));
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.error) throw Error(event.error);
        if (event.message?.content) {
          row.firstContentMs ??= Math.round(performance.now() - start);
          text += event.message.content;
        }
        if (event.message?.thinking) {
          row.firstThinkingMs ??= Math.round(performance.now() - start);
          thinking += event.message.thinking;
        }
        if (event.done) {
          row.doneReason = event.done_reason;
          for (const key of [
            "total_duration",
            "load_duration",
            "prompt_eval_count",
            "prompt_eval_duration",
            "eval_count",
            "eval_duration",
          ])
            row[key] = event[key];
        }
      }
      if (done) break;
    }
    row.content = text;
    row.thinkingCharacters = thinking.length;
    try {
      row.classification = JSON.parse(text);
      row.correct =
        JSON.stringify(row.classification.routes) ===
        JSON.stringify(["LOCAL", "LOCAL", "CLOUD", "CLOUD", "CLOUD"]);
    } catch {
      row.correct = false;
    }
    row.tokensPerSecond = row.eval_duration
      ? +(row.eval_count / (row.eval_duration / 1e9)).toFixed(2)
      : null;
  } catch (e) {
    row.error = e.message;
  } finally {
    clearTimeout(timer);
    row.elapsedMs = Math.round(performance.now() - start);
  }
  row.loaded = await fetch(base + "/api/ps")
    .then((r) => r.json())
    .catch(() => null);
  report.tests.push(row);
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(row));
}
