// End-to-end check for "Folders on this Mac" on a throwaway stack: its own
// Compose project, port, workspace, fake home folder, override file and
// bridge port. The default stack and compose.override.yaml are never touched,
// and everything is removed afterwards (pass --keep to inspect it).
//
//   node scripts/verify-host-folders.mjs [--keep]
//
// Needs Docker and Google Chrome (Playwright drives the installed browser).
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const keep = process.argv.includes("--keep");
const project = `zarduk-hostfolders-${process.pid}`;
if (project === "zarduk") throw Error("Refusing to use the default project");
const sandbox = realpathSync(
  mkdtempSync(path.join(os.tmpdir(), "zarduk-hostfolders-")),
);
const home = path.join(sandbox, "home");
const shared = path.join(home, "Code", "demo-app");
mkdirSync(shared, { recursive: true });
mkdirSync(path.join(home, "Documents"));
mkdirSync(path.join(sandbox, "projects"));
mkdirSync(path.join(sandbox, "compose"));
writeFileSync(path.join(shared, "README.md"), "# Demo app\n");
const override = path.join(sandbox, "compose", "compose.override.yaml");
const studioPort = 4500 + (process.pid % 90);
const bridgePort = 4600 + (process.pid % 90);
const shots = path.join(repo, "test-results");
mkdirSync(shots, { recursive: true });
const env = {
  ...process.env,
  STUDIO_PORT: String(studioPort),
  BRIDGE_PORT: String(bridgePort),
  WORKSPACE_PATH: path.join(sandbox, "workspace"),
  PROJECTS_ROOT: path.join(sandbox, "projects"),
};
const run = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, {
    cwd: repo,
    env,
    encoding: "utf8",
    stdio: options.capture ? "pipe" : "inherit",
  });
  return result;
};
// Always name the project and the base file so no other override is merged.
const compose = (...a) =>
  run("docker", ["compose", "-p", project, "-f", "compose.yaml", ...a]);
const composeWithOverride = (...a) =>
  run("docker", [
    "compose",
    "-p",
    project,
    "-f",
    "compose.yaml",
    ...(existsSync(override) ? ["-f", override] : []),
    ...a,
  ]);
const check = (ok, message) => {
  if (!ok) throw Error("Check failed: " + message);
  console.log("ok -", message);
};
const studio = `http://127.0.0.1:${studioPort}`;
const api = async (p, body) => {
  const r = await fetch(studio + "/api" + p, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.json();
};

let bridge, browser;
let status = 1;
try {
  console.log(`Throwaway stack ${project} on ${studio} (sandbox ${sandbox})`);
  if (run("node", ["scripts/prepare-workspace.mjs"]).status !== 0)
    throw Error("Workspace preparation failed");
  if (compose("build", "studio", "worker").status !== 0)
    throw Error("Build failed");
  if (compose("up", "-d", "--wait", "studio").status !== 0)
    throw Error("Stack did not become healthy");

  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
  });
  await page.goto(studio);
  const openPicker = async () => {
    await page
      .getByRole("combobox", { name: "Selected workspace", exact: true })
      .selectOption("__browse");
    const picker = page.getByRole("dialog", { name: "Open project folder" });
    await picker.getByRole("tab", { name: "Folders on this Mac" }).click();
    return picker;
  };
  let picker = await openPicker();
  await picker.getByText("Start the host bridge to add folders").waitFor();
  await page.screenshot({ path: path.join(shots, "host-folders-offline.png") });
  check(true, "bridge offline is explained");

  bridge = spawn(process.execPath, ["scripts/host-bridge.mjs"], {
    cwd: repo,
    env: {
      ...env,
      BRIDGE_HOME: home,
      BRIDGE_COMPOSE_PROJECT: project,
      BRIDGE_COMPOSE_OVERRIDE: override,
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  await new Promise((r) => setTimeout(r, 1500));
  await picker.getByRole("button", { name: "Check again" }).click();
  await picker.getByRole("button", { name: "Add a folder…" }).click();
  await picker.getByRole("button", { name: "📁 Code", exact: true }).click();
  await picker
    .getByRole("button", { name: "📁 demo-app", exact: true })
    .click();
  await page.screenshot({ path: path.join(shots, "host-folders-browse.png") });
  await picker.getByRole("button", { name: /Share and open/ }).click();
  await picker.getByText("Mounting demo-app…").waitFor();
  await page.screenshot({
    path: path.join(shots, "host-folders-restarting.png"),
  });
  await picker.waitFor({ state: "detached", timeout: 180000 });
  check(true, "picker closed after the restart and opened the folder");
  check(
    readFileSync(override, "utf8").includes(JSON.stringify(shared)),
    "override written to the throwaway path",
  );
  check(
    !existsSync(path.join(repo, "compose.override.yaml")),
    "repository compose.override.yaml untouched",
  );
  const state = await api("/state");
  const mounted = state.projects.find((p) =>
    p.path.startsWith("/host-projects/demo-app-"),
  );
  check(Boolean(mounted), `project registered at ${mounted?.path}`);
  const write = composeWithOverride(
    "exec",
    "-T",
    "worker",
    "sh",
    "-c",
    `cat ${mounted.path}/README.md && echo from-worker > ${mounted.path}/worker.txt && ls /host-projects | wc -l`,
  );
  check(write.status === 0, "worker reads and writes the shared folder");
  check(
    readFileSync(path.join(shared, "worker.txt"), "utf8") === "from-worker\n",
    "worker write visible on the host",
  );
  const studioWrite = run(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      "compose.yaml",
      "-f",
      override,
      "exec",
      "-T",
      "studio",
      "sh",
      "-c",
      `touch ${mounted.path}/studio.txt`,
    ],
    { capture: true },
  );
  check(studioWrite.status !== 0, "Studio mount is read-only");
  const inspect = run(
    "docker",
    ["inspect", `${project}-worker-1`, "--format", "{{json .Mounts}}"],
    { capture: true },
  );
  const mounts = JSON.parse(inspect.stdout);
  check(
    mounts.some((m) => m.Source === shared && m.RW) &&
      !mounts.some((m) => /docker\.sock/.test(m.Source)),
    "worker has the folder read/write and no Docker socket",
  );

  picker = await openPicker();
  await picker.getByText(shared).waitFor();
  await page.screenshot({ path: path.join(shots, "host-folders-list.png") });
  // The room uses the project, so first switch it back to the workspace.
  await page.keyboard.press("Escape");
  await page
    .getByRole("combobox", { name: "Selected workspace", exact: true })
    .selectOption("workspace");
  await page.waitForTimeout(1000);
  picker = await openPicker();
  await picker.getByRole("button", { name: "Stop sharing demo-app" }).click();
  await page.screenshot({
    path: path.join(shots, "host-folders-remove.png"),
  });
  await picker
    .getByRole("button", { name: "Stop sharing", exact: true })
    .click();
  await picker.getByText("No folders shared yet.").waitFor({
    timeout: 180000,
  });
  check(!existsSync(override), "override removed after the last folder");
  const after = await api("/state");
  check(
    !after.projects.some((p) => p.path === mounted.path),
    "project archived on removal",
  );
  check(
    existsSync(path.join(shared, "README.md")),
    "files stay on the host after removal",
  );
  status = 0;
} catch (error) {
  console.error(error);
} finally {
  await browser?.close();
  if (bridge) {
    bridge.kill("SIGTERM");
    await new Promise((r) => bridge.once("close", r));
  }
  if (keep)
    console.log(
      `Kept ${project}. Remove it with: docker compose -p ${project} down -v`,
    );
  else {
    composeWithOverride("down", "-v", "--remove-orphans", "--rmi", "local");
    rmSync(sandbox, { recursive: true, force: true });
    rmSync(path.join(repo, "data/host-bridge/shared-folders.json"), {
      force: true,
    });
  }
}
process.exit(status);
