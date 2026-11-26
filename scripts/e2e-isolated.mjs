// Run the browser tests against a throwaway stack: its own Compose project,
// port, workspace and volumes. Your running Studio and its data are never
// touched, and everything is removed afterwards (pass --keep to inspect it).
//
//   npm run test:e2e:isolated
//   npm run test:e2e:isolated -- --keep
//   npm run test:e2e:isolated -- tests/e2e/studio-create.spec.ts
//   E2E_LIVE=1 npm run test:e2e:isolated   # also run @live tests (needs
//                                          # Ollama and provider accounts)
//
// CI runs this same script; tests tagged @live skip unless E2E_LIVE is set.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const specs = args.filter((a) => a !== "--keep");
const project = `zarduk-e2e-${process.pid}`;
const sandbox = mkdtempSync(path.join(os.tmpdir(), "zarduk-e2e-"));
// One folder for the "Open project folder" picker test to authorize.
mkdirSync(path.join(sandbox, "projects", "sample-project", "app"), {
  recursive: true,
});
const env = {
  ...process.env,
  STUDIO_PORT: String(4400 + (process.pid % 90)),
  WORKSPACE_PATH: path.join(sandbox, "workspace"),
  PROJECTS_ROOT: path.join(sandbox, "projects"),
};
const run = (cmd, cmdArgs, options = {}) => {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: repo,
    env,
    stdio: "inherit",
    ...options,
  });
  return result.status ?? 1;
};
const compose = (...a) =>
  run("docker", ["compose", "-p", project, "--profile", "test", ...a]);

let status = 1;
try {
  console.log(`Isolated stack ${project} (workspace ${sandbox})`);
  if (run("node", ["scripts/prepare-workspace.mjs"]) !== 0)
    throw Error("Workspace preparation failed");
  // On Linux (e.g. GitHub Actions) bind mounts keep host ownership, and the
  // worker runs as a different user, so it couldn't write to the throwaway
  // workspace. These are temp folders, so opening them up is safe.
  if (process.platform === "linux") run("chmod", ["-R", "a+rwX", sandbox]);
  if (compose("build") !== 0) throw Error("Build failed");
  if (compose("up", "-d", "--wait", "studio") !== 0)
    throw Error("Stack did not become healthy");
  status = compose(
    "run",
    "--rm",
    "-e",
    `E2E_LIVE=${process.env.E2E_LIVE || ""}`,
    "e2e",
    "npx",
    "playwright",
    "test",
    ...specs,
  );
} catch (error) {
  console.error(error.message);
} finally {
  if (keep)
    console.log(
      `Kept ${project}. Remove it with: docker compose -p ${project} --profile test down -v`,
    );
  else {
    // --rmi local also deletes the images this run built (they add up fast).
    compose("down", "-v", "--remove-orphans", "--rmi", "local");
    rmSync(sandbox, { recursive: true, force: true });
  }
}
process.exit(status);
