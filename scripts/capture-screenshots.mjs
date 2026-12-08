// Refresh the README screenshots (docs/screenshots/*.png) from a throwaway
// stack with demo data, so they never show your own projects or tasks.
//
//   npm run docs:screenshots
//
// Needs Docker. Your running Studio is never touched; the
// throwaway stack, its volumes and images are removed afterwards.
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

// A small demo project in the throwaway workspace, so History has branches
// and merges to draw and Files & Editor has a README with a diagram.
function seedDemoProject(workspace) {
  const git = (...a) => {
    const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...a], {
      cwd: workspace,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Alex Owner",
        GIT_AUTHOR_EMAIL: "alex@example.com",
        GIT_COMMITTER_NAME: "Alex Owner",
        GIT_COMMITTER_EMAIL: "alex@example.com",
      },
    });
    if (result.status !== 0)
      throw Error(`git ${a[0]} failed in the demo project`);
  };
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(workspace, file)), { recursive: true });
    writeFileSync(path.join(workspace, file), text);
  };
  const commit = (file, line, message, agent) => {
    appendFileSync(path.join(workspace, file), line + "\n");
    git("add", "-A");
    git(
      "commit",
      "-q",
      ...(agent ? [`--author=${agent} <agent@zarduk.local>`] : []),
      "-m",
      message,
    );
  };
  git("checkout", "-q", "-B", "main");
  write(
    "README.md",
    [
      "# Web Shop",
      "",
      "A small online shop: a React storefront, an API and a background worker.",
      "",
      "## Architecture",
      "",
      "```mermaid",
      "flowchart LR",
      "  Browser --> API[API server]",
      "  API --> DB[(Database)]",
      "  API --> Queue{{Job queue}}",
      "  Queue --> Worker",
      "```",
      "",
      "## Commands",
      "",
      "| Command | What it does |",
      "| --- | --- |",
      "| `npm test` | Runs the unit tests |",
      "| `npm run build` | Builds the storefront |",
      "",
      "See the [setup guide](docs/setup.md).",
      "",
    ].join("\n"),
  );
  write("docs/setup.md", "# Setup\n\nRun `npm install`, then `npm test`.\n");
  write(
    "package.json",
    JSON.stringify(
      {
        name: "web-shop",
        scripts: { test: "vitest run", build: "vite build" },
      },
      null,
      2,
    ) + "\n",
  );
  write(
    "src/cart.ts",
    "export const price = (cents: number) => (cents / 100).toFixed(2);\n",
  );
  git("add", "-A");
  git("commit", "-q", "-m", "Initial project setup");
  commit("src/cart.ts", "export const empty = [];", "Add cart model");
  git("tag", "v0.1");
  git("checkout", "-q", "-b", "feature/checkout");
  commit("src/checkout.ts", "export const steps = 3;", "Start checkout flow");
  commit(
    "src/checkout.ts",
    "export const validate = true;",
    "Add a sticky checkout button (TASK-main-001)",
    "Frontend Developer",
  );
  git("checkout", "-q", "main");
  commit(
    "src/cart.ts",
    "export const round = Math.round;",
    "Fix price rounding",
  );
  git("checkout", "-q", "-b", "fix/product-cards");
  commit(
    "src/cards.css",
    ".card { gap: 12px; }",
    "Tidy product card spacing (TASK-main-003)",
    "UI Designer",
  );
  git("checkout", "-q", "main");
  git(
    "merge",
    "-q",
    "--no-ff",
    "feature/checkout",
    "-m",
    "Merge feature/checkout",
  );
  commit("package.json", "", "Bump dependencies");
  git(
    "merge",
    "-q",
    "--no-ff",
    "fix/product-cards",
    "-m",
    "Merge fix/product-cards",
  );
  commit("docs/setup.md", "Tests need Node.js 24.", "Update the setup guide");
}

let status = 1;
try {
  if (run("node", ["scripts/prepare-workspace.mjs"]) !== 0)
    throw Error("Workspace preparation failed");
  seedDemoProject(env.WORKSPACE_PATH);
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
await nav("History");
await page.locator(".git-row").first().waitFor();
await page.getByRole("button", { name: /sticky checkout button/ }).first().click();
await page.locator(".git-patch").waitFor();
await page.mouse.move(2, 890);
await page.screenshot({ path: "/shots/history.png" });
await nav("Files & Editor");
await page.locator(".doc-diagram svg").waitFor({ timeout: 30000 });
await page.mouse.move(2, 890);
await page.screenshot({ path: "/shots/files.png" });
await page.getByRole("button", { name: "src", exact: true }).click();
await page.getByRole("button", { name: "cart.ts", exact: true }).click();
await page.locator(".cm-content").waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
await page.mouse.move(2, 890);
await page.screenshot({ path: "/shots/editor.png" });
await shot("logs", "Logs");
await shot("connectors", "Settings & Connectors");
await browser.close();
`,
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
