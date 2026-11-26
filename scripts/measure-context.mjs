// Measure how much of a local model's context window OpenCode uses before
// your task even starts (its system prompt + tool definitions + Zarduk's
// wrapper). Runs one real, read-only-in-spirit task on a throwaway stack with a
// logging proxy in front of Ollama, then replays the first request to a freshly
// loaded model so Ollama reports the exact prompt size.
//
//   npm run measure:context
//   npm run measure:context -- --model qwen3.5:4b --tools restricted
//
// Needs Docker and Ollama running on this Mac. Your running Studio and its data
// are never touched; the throwaway stack, its volumes and images are removed.
import http from "node:http";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const model = option("model", process.env.OPENCODE_MODEL || "qwen3.5:4b");
const tools = option("tools", "project"); // "project" or "restricted"
const ollama = "http://127.0.0.1:11434";
const proxyPort = 11400 + (process.pid % 90);
const project = `zarduk-measure-${process.pid}`;
const port = 4500 + (process.pid % 90);
const base = `http://127.0.0.1:${port}/api`;

// 1. Logging proxy: forwards everything to Ollama, keeps /v1 chat bodies.
const captured = [];
const proxied = [];
const proxy = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    proxied.push(`${req.method} ${req.url}`);
    if (req.url?.startsWith("/v1/chat/completions"))
      try {
        captured.push(JSON.parse(body.toString("utf8")));
      } catch {
        /* not JSON */
      }
    const upstream = http.request(
      `${ollama}${req.url}`,
      {
        method: req.method,
        headers: { ...req.headers, host: "127.0.0.1:11434" },
      },
      (r) => {
        res.writeHead(r.statusCode || 502, r.headers);
        r.pipe(res);
      },
    );
    upstream.on("error", (e) => {
      res.writeHead(502);
      res.end(String(e));
    });
    upstream.end(body);
  });
});
await new Promise((r) => proxy.listen(proxyPort, "127.0.0.1", r));

const sandbox = mkdtempSync(path.join(os.tmpdir(), "zarduk-measure-"));
mkdirSync(path.join(sandbox, "projects"));
const env = {
  ...process.env,
  STUDIO_PORT: String(port),
  WORKSPACE_PATH: path.join(sandbox, "workspace"),
  PROJECTS_ROOT: path.join(sandbox, "projects"),
  OLLAMA_URL: `http://host.docker.internal:${proxyPort}`,
  OPENCODE_MODEL: model,
  OLLAMA_MODEL: model,
};
const run = (cmd, a) =>
  spawnSync(cmd, a, { cwd: repo, env, stdio: "inherit" }).status ?? 1;
const compose = (...a) => run("docker", ["compose", "-p", project, ...a]);
const api = async (p, body) => {
  const r = await fetch(base + p, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await r.json();
  if (!r.ok) throw Error(`${p}: ${value.error || r.status}`);
  return value;
};
const until = async (check, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw Error(`Timed out waiting for ${what}`);
};

let status = 1;
try {
  console.log(
    `Throwaway stack ${project} on port ${port}; proxy on ${proxyPort}`,
  );
  if (run("node", ["scripts/prepare-workspace.mjs"]) !== 0)
    throw Error("Workspace preparation failed");
  if (compose("up", "-d", "--build", "--wait") !== 0)
    throw Error("Stack did not become healthy");
  const { department, instances } = await api("/org/studios", {
    requestId: randomUUID(),
    name: "Context measurement",
    projectId: "workspace",
    team: "general",
    executionAccess: tools === "project" ? "project" : "restricted",
    approveWorkspaceEdits: tools === "project",
  });
  const developer = instances.find((a) => a.name === "Developer");
  const task = await api("/studio/requests", {
    requestId: randomUUID(),
    projectId: "workspace",
    departmentId: department.id,
    executionMode: "local",
    workflow: "single",
    specialistId: developer.id,
    prompt:
      "List the files in this project folder and summarize README.md in two sentences. Do not change any files.",
  });
  const waiting = await until(
    async () => {
      const t = (await api("/state")).tasks.find((x) => x.id === task.id);
      return t?.state === "awaiting_approval" ? t : undefined;
    },
    120000,
    "the task to reach approval",
  );
  await api(`/tasks/${task.id}/approve-plan`, {
    approvePlan: true,
    checkpoint: !waiting.assignment?.readOnly,
  });
  console.log("Approved; waiting for OpenCode's first model request…");
  let last = "";
  await until(
    async () => {
      if (captured.length) return true;
      const t = (await api("/state")).tasks.find((x) => x.id === task.id);
      const now =
        `${t?.state} ${t?.queueReason || ""} ${t?.error || ""}`.trim();
      if (now !== last) console.log(`  task: ${(last = now)}`);
      if (["failed", "cancelled", "completed"].includes(t?.state))
        throw Error(`Task ended (${now}) before any model request was seen`);
      return false;
    },
    600000,
    "the first model request",
  );
  const first = captured[0];
  // 2. Exact size: replay the first request to a freshly loaded model.
  const runtime = first.model;
  await fetch(`${ollama}/api/generate`, {
    method: "POST",
    body: JSON.stringify({ model: runtime, keep_alive: 0 }),
  });
  const system = first.messages.filter((m) => m.role === "system");
  const others = first.messages.filter((m) => m.role !== "system");
  const text = (m) =>
    typeof m.content === "string" ? m.content : JSON.stringify(m.content);
  const count = async (messages, toolList) => {
    const r = await fetch(`${ollama}/api/chat`, {
      method: "POST",
      body: JSON.stringify({
        model: runtime,
        messages,
        tools: toolList,
        stream: false,
        think: false,
        keep_alive: 0,
        options: { num_predict: 1 },
      }),
    });
    return (await r.json()).prompt_eval_count;
  };
  const total = await count(first.messages, first.tools);
  const withoutTools = await count(first.messages, undefined);
  const systemOnly = await count(system, undefined);
  const report = {
    model: runtime,
    tools,
    toolCount: first.tools?.length || 0,
    toolNames: (first.tools || []).map((t) => t.function?.name || t.name),
    tokens: {
      total,
      toolDefinitions: total - withoutTools,
      systemPrompt: systemOnly,
      taskAndAgentMessages: withoutTools - systemOnly,
    },
    characters: {
      systemPrompt: system.map(text).join("").length,
      taskAndAgentMessages: others.map(text).join("").length,
      toolDefinitions: JSON.stringify(first.tools || []).length,
    },
  };
  console.log(JSON.stringify(report, null, 2));
  status = 0;
} catch (error) {
  console.error(error.message);
  console.error("--- worker log (last 60 lines) ---");
  run("docker", ["compose", "-p", project, "logs", "--tail", "60", "worker"]);
  console.error("--- proxy saw ---", proxied.slice(-15).join("\n"));
} finally {
  compose("down", "-v", "--remove-orphans", "--rmi", "local");
  rmSync(sandbox, { recursive: true, force: true });
  proxy.close();
}
process.exit(status);
