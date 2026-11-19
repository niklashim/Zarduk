// Explicit local-only integration check. Creates and removes its own test folder,
// room and agent; never starts Codex or a paid model.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
const base = process.env.STUDIO_URL || "http://127.0.0.1:4310";
const stamp = Date.now().toString();
const name = `project-tools-check-${stamp}`;
const folder = path.resolve("workspace", name);
const roomId = `tools_check_${stamp}`;
let project, instance, task;
const evidence = path.resolve("docs/v3/evidence/project-flow");
await fs.mkdir(evidence, { recursive: true });
async function api(url, body) {
  const r = await fetch(
    base + "/api" + url,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const value = await r.json();
  if (!r.ok) throw Error(`${url}: ${r.status} ${JSON.stringify(value)}`);
  return value;
}
try {
  await fs.mkdir(folder);
  await fs.writeFile(
    path.join(folder, "README.md"),
    "# Verification project\nOnly this test folder may be edited.\n",
  );
  project = await api("/projects/register", {
    relativePath: `${path.basename(process.cwd())}/workspace/${name}`,
  });
  await api("/org/departments", {
    id: roomId,
    name: "Project tools verification",
    projectId: project.id,
    executionAccess: "project",
  });
  instance = (
    await api("/org/instances", {
      departmentId: roomId,
      templateId: (await api("/org")).instances.find(
        (a) => a.id === "studio_engineer",
      ).templateId,
      name: "Project tools verifier",
    })
  ).instance;
  assert.equal(instance.permissions.tools, "project");
  const code =
    "const fs=await import('node:fs/promises');const r=await fetch('https://example.com');await fs.mkdir('art',{recursive:true});await fs.writeFile('art/check.svg','<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"64\" height=\"64\"><rect width=\"64\" height=\"64\" fill=\"#8b5cf6\"/></svg>');const proof={cwd:process.cwd(),httpStatus:r.status};await fs.writeFile('proof.json',JSON.stringify(proof));console.log(JSON.stringify(proof));";
  const command =
    "node --input-type=module -e '" + code.replaceAll("'", "'\\''") + "'";
  task = await api("/org/tasks", {
    projectId: project.id,
    departmentId: roomId,
    agentInstanceId: instance.id,
    title: "Verify real project terminal, internet and SVG output",
    provider: "local",
    executionMode: "local",
    checkpoint: true,
    prompt: `Use the shell tool exactly once with workdir ${project.path} to run this command:\n${command}\nThen report the command result. The command only reads a public site and creates art/check.svg and proof.json in this test project. Do not call an AI provider, edit other files, or use other tools.`,
  });
  assert.equal(task.provider, "local");
  const deadline = Date.now() + 180000;
  while (
    !["completed", "failed", "cancelled", "interrupted"].includes(task.state)
  ) {
    if (Date.now() > deadline)
      throw Error(
        `Local verification timeout: ${task.state} ${task.queueReason || ""}`,
      );
    await new Promise((r) => setTimeout(r, 1000));
    task = await api(`/tasks/${task.id}`);
  }
  const events = await api(`/tasks/${task.id}/events`);
  await fs.writeFile(
    path.join(evidence, "local-project-task.json"),
    JSON.stringify({ task, events }, null, 2),
  );
  assert.equal(task.state, "completed", task.error || JSON.stringify(events));
  const proof = JSON.parse(
    await fs.readFile(path.join(folder, "proof.json"), "utf8"),
  );
  assert.equal(proof.cwd, project.path);
  assert.equal(proof.httpStatus, 200);
  assert.match(
    await fs.readFile(path.join(folder, "art/check.svg"), "utf8"),
    /<svg/,
  );
  assert(task.checkpointRef);
  assert(task.changes.some((c) => c.path === "art/check.svg"));
  await fs.copyFile(
    path.join(folder, "art/check.svg"),
    path.join(evidence, "generated-check.svg"),
  );
  await fs.writeFile(
    path.join(evidence, "local-project-proof.json"),
    JSON.stringify(
      {
        taskId: task.id,
        project,
        proof,
        checkpoint: task.checkpointRef,
        provider: task.provider,
        hostedInferenceInvoked: false,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify(
      {
        passed: true,
        taskId: task.id,
        ...proof,
        changes: task.changes,
        usage: task.usage,
      },
      null,
      2,
    ),
  );
} finally {
  if (task) {
    const current = await api(`/tasks/${task.id}`);
    if (
      !["completed", "failed", "cancelled", "interrupted"].includes(
        current.state,
      )
    )
      await api(`/tasks/${task.id}/cancel`, {});
    await api("/tasks/history/clear", { taskIds: [task.id] });
  }
  if (instance) await api(`/org/instances/${instance.id}/remove`, {});
  if (project) {
    await api(`/org/departments/${roomId}`, { disabled: true });
    await api(`/projects/${project.id}/archive`, {});
    await fs.rm(folder, { recursive: true, force: true });
  }
}
