// Refresh the README screenshots (docs/screenshots/*.png) from a throwaway
// stack with demo data, so they never show your own projects or tasks.
//
//   npm run docs:screenshots
//
// Needs Docker, and Ollama on this Mac for the Room Chat reply (skipped with a
// note if no local model answers). Your running Studio is never touched; the
// throwaway stack, its volumes and images are removed afterwards.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = path.join(repo, "docs", "screenshots");
const project = `zarduk-shots-${process.pid}`;
const port = 4600 + (process.pid % 90);
const base = `http://127.0.0.1:${port}/api`;
const sandbox = mkdtempSync(path.join(os.tmpdir(), "zarduk-shots-"));
mkdirSync(path.join(sandbox, "projects"));
const env = {
  ...process.env,
  STUDIO_PORT: String(port),
  WORKSPACE_PATH: path.join(sandbox, "workspace"),
  PROJECTS_ROOT: path.join(sandbox, "projects"),
};
const run = (cmd, a) =>
  spawnSync(cmd, a, { cwd: repo, env, stdio: "inherit" }).status ?? 1;
const compose = (...a) =>
  run("docker", ["compose", "-p", project, "--profile", "test", ...a]);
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let status = 1;
try {
  if (run("node", ["scripts/prepare-workspace.mjs"]) !== 0)
    throw Error("Workspace preparation failed");
  if (compose("up", "-d", "--build", "--wait", "studio") !== 0)
    throw Error("Stack did not become healthy");
  // Demo team: the General starting team plus a few suggested specialists.
  const { department, instances } = await api("/org/studios", {
    requestId: randomUUID(),
    name: "Web Shop",
    projectId: "workspace",
    team: "general",
    extraAgents: ["frontend_developer", "ui_designer", "devops_engineer"],
    executionAccess: "project",
    approveWorkspaceEdits: true,
  });
  const agent = (name) => instances.find((a) => a.name === name).id;
  for (const [who, prompt] of [
    ["Frontend Developer", "Add a sticky checkout button to the cart page."],
    [
      "QA Tester",
      "Check the cart totals with discounts and report any errors.",
    ],
    ["UI Designer", "Tidy the spacing and alignment of the product cards."],
  ])
    await api("/studio/requests", {
      requestId: randomUUID(),
      projectId: "workspace",
      departmentId: department.id,
      executionMode: "local",
      workflow: "single",
      specialistId: agent(who),
      prompt,
    });
  // A real Project Manager reply for Room Chat (local model).
  let chat = false;
  try {
    await api("/chat", {
      projectId: "workspace",
      departmentId: department.id,
      executionMode: "local",
      content: "Who on the team should handle the checkout page redesign?",
    });
    for (let i = 0; i < 60 && !chat; i++) {
      await wait(3000);
      const messages = (await api("/state")).messages || [];
      chat = messages.some(
        (m) => m.role === "assistant" && m.state === "completed" && m.content,
      );
    }
  } catch (error) {
    console.warn(`Room Chat reply skipped: ${error.message}`);
  }
  await wait(3000);
  const script = path.join(sandbox, "shots.mjs");
  writeFileSync(
    script,
    `import { chromium } from "@playwright/test";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://127.0.0.1:4310");
await page.evaluate(() => {
  localStorage.setItem("zarduk.startupGuide.v1", "done");
  localStorage.setItem("zarduk.theme", "original");
});
await page.reload();
await page.getByLabel("Selected department").selectOption(${JSON.stringify(department.id)});
await page.waitForTimeout(1500);
const nav = (name) => page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
const shot = async (name, page_, wait = 1500) => {
  await nav(page_);
  await page.waitForTimeout(wait);
  await page.mouse.move(2, 890);
  await page.screenshot({ path: "/shots/" + name + ".png" });
};
await shot("studio", "Studio");
await shot("studio-world", "Studio World", 3000);
await shot("room-chat", "Room Chat", 2000);
await shot("agents", "Agents");
await shot("tasks", "Tasks");
await shot("logs", "Logs");
await shot("connectors", "Settings & Connectors");
await browser.close();
`,
  );
  if (!chat)
    console.warn(
      "No Room Chat reply arrived; room-chat.png shows the empty room.",
    );
  status = compose(
    "run",
    "--rm",
    "-v",
    `${shots}:/shots`,
    "-v",
    `${script}:/app/shots.mjs`,
    "e2e",
    "node",
    "shots.mjs",
  );
  if (status === 0) console.log(`Updated screenshots in ${shots}`);
} catch (error) {
  console.error(error.message);
} finally {
  compose("down", "-v", "--remove-orphans", "--rmi", "local");
  rmSync(sandbox, { recursive: true, force: true });
}
process.exit(status);
