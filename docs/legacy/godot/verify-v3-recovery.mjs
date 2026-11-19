// Explicit live test: cancels a read-only run, crashes ONLY the studio backend,
// and verifies the native worker is reset without replaying the interrupted task.
// No cloud inference or workspace edits. Requires the running Docker room stack.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile } from "node:fs/promises";
if (process.env.STUDIO_ALLOW_RESTART_TEST !== "1")
  throw Error(
    "Set STUDIO_ALLOW_RESTART_TEST=1 to authorize restarting the local test backend.",
  );
const origin = "http://127.0.0.1:4310";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function api(path, body) {
  const r = await fetch(origin + "/api" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error(`${path}: HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}
async function until(read, accept, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const value = await read();
      if (accept(value)) return value;
    } catch {}
    await sleep(500);
  }
  throw Error("Timed out waiting for live recovery test condition");
}
const before = await api("/state");
assert(
  !before.tasks.some((t) =>
    ["queued", "connecting", "running", "validating"].includes(t.state),
  ),
  "Run only when the local queue is idle",
);
const departmentTest=process.env.STUDIO_DEPARTMENT_TEST==="1";
const input = {
  ...(departmentTest?{departmentId:"infra",agentInstanceId:"infra_network"}:{}),
  projectId: "sandbox",
  provider: "local",
  agentId: "dev_qa",
  executionTool: "opencode",
  checkpoint: false,
  risk: "low",
  prompt:
    "Read the Godot project configuration and give a detailed read-only review of its validation needs. Use read tools only. No workspace writes.",
};
const cancel = await api(departmentTest?"/org/tasks":"/tasks", {
  ...input,
  title: "V3 live process cancellation check",
});
await until(
  () => api(`/tasks/${cancel.id}`),
  (t) => t.state === "running",
);
await api(`/tasks/${cancel.id}/cancel`, {});
const cancelled = await until(
  () => api(`/tasks/${cancel.id}`),
  (t) => t.state === "cancelled",
);
assert.equal(cancelled.changes.length, 0);
const crash = await api(departmentTest?"/org/tasks":"/tasks", {
  ...input,
  title: "V3 live restart recovery check",
});
await until(
  () => api(`/tasks/${crash.id}`),
  (t) => t.state === "running",
);
const dependent = await api(departmentTest?"/org/tasks":"/tasks", {
  ...input,
  title: "V3 persisted dependency recovery check",
  dependencies: [crash.id],
});
const queued = await api(departmentTest?"/org/tasks":"/tasks", {
  ...input,
  title: "V3 queued analysis recovery check",
  agentId: "dev_manager",
  ...(departmentTest?{departmentId:"game",agentInstanceId:"dev_manager"}:{}),
  executionTool: "ollama",
  prompt:
    "Give one short sentence describing a Godot import check. Read-only analysis.",
});
const docker = promisify(execFile);
const compose = ["compose", "-f", "compose.yaml", "-f", "compose.room.yaml"];
await docker("docker", [...compose, "kill", "-s", "SIGKILL", "studio"]);
await docker("docker", [...compose, "up", "-d", "studio"]);
const recovered = await until(
  () => api(`/tasks/${crash.id}`),
  (t) => t.state === "interrupted",
  60000,
);
await sleep(2000);
const events = await api(`/tasks/${crash.id}/events`);
assert.equal(
  events.filter((e) => e.kind === "worker.started").length,
  1,
  "Interrupted run must not be replayed",
);
assert.equal((await api(`/tasks/${cancel.id}`)).state, "cancelled");
const resumed = await until(
  () => api(`/tasks/${queued.id}`),
  (t) => t.state === "completed",
  60000,
);
const resumedEvents = await api(`/tasks/${queued.id}/events`);
assert.equal(resumedEvents.filter((e) => e.kind === "task.running").length, 1);
const retainedDependency = await api(`/tasks/${dependent.id}`);
assert.equal(retainedDependency.state, "waiting_dependency");
assert(retainedDependency.error?.includes("Dependency"));
await api(`/tasks/${dependent.id}/cancel`, {});
// Verify orderly shutdown too: stop the process before closing the SQLite store.
const graceful = await api(departmentTest?"/org/tasks":"/tasks", {
  ...input,
  title: "V3 orderly shutdown verification",
});
await until(
  () => api(`/tasks/${graceful.id}`),
  (t) => t.state === "running",
);
await docker("docker", [...compose, "restart", "-t", "10", "studio"]);
const orderly = await until(
  () => api(`/tasks/${graceful.id}`),
  (t) => t.state === "interrupted",
  60000,
);
const after = await api("/state");
if(departmentTest){
  assert.deepEqual(after.organization,before.organization,"Registry, skills and policy must survive restart unchanged");
  assert.equal(recovered.assignment.instanceId,"infra_network");
  assert.equal(resumed.departmentId,"game");
}
for (const plan of before.plans || [])
  assert(after.plans.some((p) => p.id === plan.id));
for (const t of before.tasks.filter((t) => t.provider === "cloud")) {
  const kept = after.tasks.find((k) => k.id === t.id);
  assert.equal(kept.state, t.state);
  assert.equal(kept.pid, t.pid);
}
const health = await api("/health");
assert.equal(health.cloud.status, "disabled");
await mkdir("docs/diagnostics", { recursive: true });
await writeFile(
  departmentTest?"docs/diagnostics/departments-recovery-verification.json":"docs/diagnostics/v3-recovery-verification.json",
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      cancelled,
      recovered,
      resumed,
      retainedDependency,
      orderly,
      workerStarts: events.filter((e) => e.kind === "worker.started").length,
      retainedPlans: (after.plans || []).map((p) => p.id),
      cloudTasksRetainedWithoutExecution: before.tasks
        .filter((t) => t.provider === "cloud")
        .map((t) => t.id),
      health,
    },
    null,
    2,
  ),
);
console.log(
  "PASS: cancellation, SIGKILL and orderly recovery, no duplicate starts, queued work resumed, dependencies/plans/cloud approvals retained.",
);
