import http from "node:http";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { CodexExecutor } from "./codex-executor.mjs";
import { codexStatus } from "./codex-status.mjs";
import {
  REGISTRY_FILE,
  addFolder,
  browseHostFolder,
  composeUpArgs,
  readRegistry,
  removeFolder,
  resolveShareable,
  writeOverride,
  writeRegistry,
} from "./host-folders.mjs";

// Private host connector: sign-in metadata and explicitly approved read-only jobs.
const root = path.resolve(process.env.BRIDGE_DATA_DIR || "data/host-bridge");
const tokenFile = process.env.BRIDGE_TOKEN_FILE || path.join(root, "token");
const runtime = process.env.BRIDGE_RUNTIME === "docker" ? "docker" : "native";
await mkdir(root, { recursive: true, mode: 0o700 });
let token;
try {
  token = (await readFile(tokenFile, "utf8")).trim();
} catch (error) {
  if (process.env.BRIDGE_TOKEN_FILE) throw error;
  token = randomBytes(32).toString("hex");
  await writeFile(tokenFile, token, { mode: 0o600 });
}
const executor = new CodexExecutor(root);
await executor.init();
// Docker must prove it can enforce the existing read-only policy before any
// hosted task is accepted. A failed probe never falls back to unsandboxed mode.
let executionError;
if (runtime === "docker") {
  try {
    await promisify(execFile)(
      "codex",
      [
        "sandbox",
        "-P",
        "zarduk-readonly",
        "-c",
        'permissions.zarduk-readonly.filesystem={":minimal"="read",":workspace_roots"={"."="read","**/.env"="deny","**/.env.*"="deny","**/.aws"="deny","**/.codex"="deny"}}',
        "-c",
        "permissions.zarduk-readonly.network.enabled=false",
        "-C",
        "/workspaces/main",
        "--",
        "/usr/bin/true",
      ],
      { timeout: 5000, maxBuffer: 16384 },
    );
  } catch {
    executionError =
      "Docker cannot enforce the Codex read-only command sandbox on this host. Execution is disabled; use the native bridge. No sandbox bypass is enabled.";
    console.error(executionError);
  }
}
// Folders on this Mac: each shared folder is bind-mounted on its own through a
// generated Compose override, then the stack is recreated. Only the native
// bridge can do this; the Docker connector has no host filesystem or Docker.
const composeDir = path.resolve(
  process.env.BRIDGE_COMPOSE_DIR ||
    path.join(path.dirname(fileURLToPath(import.meta.url)), ".."),
);
const defaultOverride = path.join(composeDir, "compose.override.yaml");
const overrideFile = path.resolve(
  process.env.BRIDGE_COMPOSE_OVERRIDE || defaultOverride,
);
const composeProject = process.env.BRIDGE_COMPOSE_PROJECT || "";
if (composeProject && !/^[a-z0-9][a-z0-9_-]*$/.test(composeProject))
  throw Error("BRIDGE_COMPOSE_PROJECT must be a Compose project name");
const registryFile = path.join(root, REGISTRY_FILE);
// Compare real paths: on macOS /tmp, /var and /etc are symlinks into /private.
const real = (p) => realpath(p).catch(() => path.resolve(p));
const folderOptions = {
  home: await real(process.env.BRIDGE_HOME || os.homedir()),
  protectedPaths: await Promise.all(
    [composeDir, root, path.dirname(overrideFile)].map(real),
  ),
};
const foldersError =
  runtime === "docker"
    ? "Folder sharing needs the native bridge on your Mac (npm run host:bridge)."
    : null;
let job = null;
const jobView = () =>
  job && {
    id: job.id,
    action: job.action,
    folderId: job.folderId,
    state: job.state,
    log: job.log.slice(-30),
    startedAt: job.startedAt,
    ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
function composeUp(label) {
  return new Promise((resolve) => {
    if (process.env.BRIDGE_COMPOSE === "off") {
      job.log.push(`${label}: container restart skipped (BRIDGE_COMPOSE=off)`);
      resolve(true);
      return;
    }
    const args = composeUpArgs({
      composeDir,
      project: composeProject,
      overrideFile,
      defaultOverride,
      overrideExists: job.overrideExists,
    });
    job.log.push(`${label}: docker ${args.join(" ")}`);
    const child = spawn("docker", args, {
      cwd: composeDir,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const collect = (chunk) => {
      for (const line of String(chunk).split(/\r?\n/))
        if (line.trim()) job.log.push(line.trim().slice(0, 300));
      if (job.log.length > 200) job.log.splice(0, job.log.length - 200);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = setTimeout(() => child.kill("SIGTERM"), 300000);
    child.on("error", (error) => {
      job.log.push(`Docker could not start: ${error.message}`);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}
async function changeFolders(action, folderId, previous, next) {
  if (job?.state === "running")
    throw Object.assign(
      Error("Containers are already restarting. Wait for that to finish."),
      { status: 409 },
    );
  // Write the override first: a hand-written override is never replaced.
  const overrideExists = await writeOverride(overrideFile, next);
  await writeRegistry(registryFile, next);
  job = {
    id: randomBytes(8).toString("hex"),
    action,
    folderId,
    state: "running",
    log: [],
    startedAt: new Date().toISOString(),
    overrideExists,
  };
  const current = job;
  // Answer the request before Compose recreates the Studio container.
  setTimeout(async () => {
    try {
      if (await composeUp("Restarting containers")) {
        current.state = "done";
      } else {
        current.log.push("Restart failed; restoring the previous folders.");
        current.overrideExists = await writeOverride(overrideFile, previous);
        await writeRegistry(registryFile, previous);
        await composeUp("Restoring");
        current.state = "failed";
        current.error =
          "Docker couldn't start the containers with this folder. The previous folders were restored. In Docker Desktop, check Settings → Resources → File sharing includes this location.";
      }
    } catch (error) {
      current.state = "failed";
      current.error = error.message;
    }
    current.finishedAt = new Date().toISOString();
  }, 400);
  return jobView();
}
async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 200000)
      throw Object.assign(Error("Request too large"), { status: 413 });
  }
  try {
    const value = JSON.parse(raw || "{}");
    if (value && typeof value === "object" && !Array.isArray(value))
      return value;
  } catch {}
  throw Object.assign(Error("Invalid JSON body"), { status: 400 });
}
async function folders(req, url) {
  if (req.method === "GET" && url.pathname === "/folders")
    return {
      available: !foldersError,
      ...(foldersError ? { error: foldersError } : {}),
      platform: process.platform,
      home: folderOptions.home,
      folders: foldersError ? [] : (await readRegistry(registryFile)).folders,
      job: jobView(),
    };
  if (foldersError) throw Object.assign(Error(foldersError), { status: 501 });
  if (req.method === "POST" && url.pathname === "/folders/browse") {
    const body = await readBody(req);
    return browseHostFolder(body.path, folderOptions);
  }
  if (req.method === "POST" && url.pathname === "/folders/choose") {
    if (process.platform !== "darwin")
      throw Object.assign(
        Error("The folder dialog is only available on macOS."),
        {
          status: 501,
        },
      );
    try {
      const { stdout } = await promisify(execFile)(
        "osascript",
        [
          "-e",
          'POSIX path of (choose folder with prompt "Choose a project folder to share with Zarduk")',
        ],
        { timeout: 300000, maxBuffer: 16384 },
      );
      return { path: stdout.trim().replace(/(.)\/$/, "$1") };
    } catch (error) {
      if (/-128|cancel/i.test(String(error.stderr || error.message)))
        return { cancelled: true };
      throw Object.assign(Error("The macOS folder dialog failed."), {
        status: 503,
      });
    }
  }
  if (req.method === "POST" && url.pathname === "/folders/share") {
    const body = await readBody(req);
    const hostPath = await resolveShareable(body.path, folderOptions);
    const previous = await readRegistry(registryFile);
    const { registry, folder, added } = addFolder(previous, hostPath);
    if (!added) return { folder, job: jobView(), alreadyShared: true };
    return {
      folder,
      job: await changeFolders("share", folder.id, previous, registry),
    };
  }
  if (req.method === "POST" && url.pathname === "/folders/unshare") {
    const body = await readBody(req);
    const previous = await readRegistry(registryFile);
    const { registry, folder } = removeFolder(previous, String(body.id || ""));
    return {
      folder,
      job: await changeFolders("unshare", folder.id, previous, registry),
    };
  }
  return null;
}
const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const received = Buffer.from(
    (req.headers.authorization || "").replace(/^Bearer /, ""),
  );
  const expected = Buffer.from(token);
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    res.writeHead(401);
    res.end(JSON.stringify({ error: "Authentication required" }));
    return;
  }
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/codex/status") {
      res.end(
        JSON.stringify({
          ...(await codexStatus()),
          runtime,
          adapter: "readonly_executor",
          mode: "approval_gated_readonly",
          executionAvailable: !executionError,
          ...(executionError ? { executionError } : {}),
        }),
      );
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      res.end(
        JSON.stringify({
          codex: await codexStatus(),
          hardware: { memoryTotal: os.totalmem(), cpu: os.cpus()[0]?.model },
        }),
      );
      return;
    }
    if (url.pathname === "/folders" || url.pathname.startsWith("/folders/")) {
      const result = await folders(req, url);
      if (result) {
        res.end(JSON.stringify(result));
        return;
      }
    }
    if (url.pathname.startsWith("/codex/runs")) {
      let body = {};
      if (req.method === "POST") {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (Buffer.byteLength(raw) > 200000)
            throw Object.assign(Error("Request too large"), { status: 413 });
        }
        body = JSON.parse(raw || "{}");
      }
      let result;
      if (req.method === "POST" && url.pathname === "/codex/runs") {
        if (executionError)
          throw Object.assign(Error(executionError), { status: 503 });
        result = await executor.start(body);
      } else if (req.method === "POST" && url.pathname === "/codex/runs/reset")
        result = await executor.reset();
      else if (/^\/codex\/runs\/[0-9a-f-]{36}(\/cancel)?$/.test(url.pathname)) {
        const id = url.pathname.split("/")[3];
        if (req.method === "GET" && !url.pathname.endsWith("/cancel"))
          result = executor.view(id);
        if (req.method === "POST" && url.pathname.endsWith("/cancel"))
          result = await executor.cancel(id);
      }
      if (result) {
        res.end(JSON.stringify(result));
        return;
      }
    }
    res.writeHead(404);
    res.end(
      JSON.stringify({
        error: "Unknown operation. Unsupported host connector operation.",
      }),
    );
  } catch (e) {
    res.writeHead(e.status || 503);
    res.end(JSON.stringify({ error: e.message || "Host connector failed" }));
  }
});
const port = Number(process.env.BRIDGE_PORT || 4314);
server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(
      `Zarduk host bridge cannot start: 127.0.0.1:${port} is already in use.\n` +
        "Stop the existing bridge in its Terminal with Ctrl+C, then run npm run host:bridge again.\n" +
        `If that Terminal is unavailable, find the listener with: lsof -nP -iTCP:${port} -sTCP:LISTEN\n` +
        "Verify it is the old Zarduk bridge, then stop its PID with: kill -TERM <PID>\n" +
        "The existing listener was left untouched.",
    );
  } else {
    console.error(`Zarduk host bridge could not listen: ${error.message}`);
  }
  process.exitCode = 1;
});
const host = process.env.BRIDGE_HOST || "127.0.0.1";
if (
  !["127.0.0.1", "0.0.0.0"].includes(host) ||
  (host === "0.0.0.0" && runtime !== "docker")
)
  throw Error(
    "Non-loopback binding is only supported inside the Docker connector",
  );
server.listen(port, host, () =>
  console.log(
    `Zarduk ${runtime} bridge: ${host}:${port}; Codex approval-gated read-only adapter. Token stored privately.`,
  ),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, async () => {
    await executor.reset();
    server.close(() => process.exit(0));
  });
