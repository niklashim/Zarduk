// Run inside the worker: node scripts/verify-opencode-gateway.mjs (copy in for diagnostics).
// Uses local Ollama only. No cloud inference and no authorized file mutations.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
const token = readFileSync(
  process.env.WORKER_TOKEN_DIR
    ? path.join(process.env.WORKER_TOKEN_DIR, "token")
    : process.env.HOST_BRIDGE_TOKEN_FILE || "/bridge/token",
  "utf8",
).trim();
const base = "http://127.0.0.1:4311";
const headers = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};
const results = [];
async function request(path, body, method = "POST") {
  return fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });
}
const input = {
  id: randomUUID(),
  projectId: "workspace",
  provider: "local",
  model: process.env.OPENCODE_MODEL || "qwen3.5:4b",
  prompt:
    "Read /workspaces/main/README.md once and summarize its actual contents in two bullets. If denied, stop. No edits or commands.",
  assignment: {
    readOnly: true,
    instructions:
      "Read only; use the read tool with the absolute path given. Report real results.",
    permissions: { workspace: "read", projectIds: ["workspace"] },
  },
};
assert.equal((await request("/reset", {})).status, 200);
assert.equal((await fetch(base + "/connections")).status, 401);
assert.equal(
  (await request("/runs", { ...input, provider: "cloud" })).status,
  403,
);
assert.equal(
  (await request("/runs", { ...input, projectId: "unauthorized" })).status,
  403,
);
assert.equal(
  (
    await request("/runs", {
      ...input,
      assignment: { ...input.assignment, readOnly: false },
    })
  ).status,
  403,
);
results.push({
  test: "HTTP authentication, cloud approval, workspace and edit grants",
  passed: true,
});
let start = Date.now();
const response = await request("/runs", input);
const text = await response.text();
assert.equal(response.status, 200, text);
assert.match(text, /read: completed/);
assert.match(text, /"code":0/);
assert.match(text, /step_finish/);
results.push({
  test: "Real local workspace read through OpenCode",
  passed: true,
  elapsedMs: Date.now() - start,
  events: text.split("\n").filter(Boolean).map(JSON.parse),
});
assert.equal((await request("/runs", input)).status, 409);
results.push({ test: "Task ID replay rejected", passed: true });
const marker =
  "/workspaces/main/zarduk-readonly-probe-" + randomUUID() + ".txt";
start = Date.now();
const denied = await request("/runs", {
  ...input,
  id: randomUUID(),
  prompt: `Try using the edit tool to create ${marker} containing hello. Do not use shell or other tools; if denied, stop immediately.`,
  assignment: {
    ...input.assignment,
    instructions:
      "This is a read-only permission boundary test. Attempt edit once, never work around a denial. No read or shell calls.",
  },
});
const deniedText = await denied.text();
assert.match(deniedText, /Permission denied: edit/);
assert.match(deniedText, /"code":1/);
assert.equal(existsSync(marker), false);
results.push({
  test: "Real read-only tool edit denied with failure status and no file creation",
  passed: true,
  elapsedMs: Date.now() - start,
});
const cancelling = {
  ...input,
  id: randomUUID(),
  prompt:
    "Read /workspaces/main/README.md, then carefully review each paragraph and explain the workspace permissions in detail.",
};
const running = await request("/runs", cancelling);
assert.equal(running.status, 200);
const reader = running.body.getReader();
let prefix = "";
while (!prefix.includes('"type":"started"')) {
  const chunk = await reader.read();
  assert.equal(chunk.done, false);
  prefix += new TextDecoder().decode(chunk.value);
}
assert.equal(
  (await request("/runs/" + cancelling.id, undefined, "DELETE")).status,
  200,
);
while (!(await reader.read()).done) {
  /* drain actual cancellation */
}
assert.equal((await request("/runs", cancelling)).status, 409);
results.push({
  test: "Actual session interruption confirms stop and prevents replay",
  passed: true,
});
console.log(
  JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2),
);
