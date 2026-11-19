import http from "node:http";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  access,
  cp,
  readdir,
  lstat,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { codexStatus } from "./codex-status.mjs";

const root = path.resolve("data/host-bridge");
await mkdir(root, { recursive: true, mode: 0o700 });
const tokenFile = path.join(root, "token");
let token;
try {
  token = (await readFile(tokenFile, "utf8")).trim();
} catch {
  token = randomBytes(32).toString("hex");
  await writeFile(tokenFile, token, { mode: 0o600 });
}
const projects = JSON.parse(
  process.env.BRIDGE_PROJECTS_JSON ||
    JSON.stringify([
      { id: "sandbox", path: path.resolve("sandbox") },
      { id: "the-rooms", path: path.resolve(".local-projects/the-rooms") },
    ]),
);
const godot =
  process.env.GODOT_BIN || "/Applications/Godot.app/Contents/MacOS/Godot";
let version = "";
try {
  version = (
    await promisify(execFile)(godot, ["--version"], { timeout: 5000 })
  ).stdout.trim();
} catch {}
let codexVersion = "";
try {
  codexVersion = (
    await promisify(execFile)("codex", ["--version"], { timeout: 5000 })
  ).stdout.trim();
} catch {}
const results = new Map();
for (const name of await readdir(root))
  if (/^result-.*\.json$/.test(name)) {
    const r = JSON.parse(await readFile(path.join(root, name), "utf8"));
    if (r.state === "running") {
      r.state = "failed";
      r.error = "Host bridge restarted during validation";
      r.finishedAt = new Date().toISOString();
    }
    results.set(r.id, r);
  }
let busy = false;
const children = new Set();
const validationChildren = new Map();
const persist = async (row) => {
  await writeFile(
    path.join(root, `result-${row.id}.json`),
    JSON.stringify(row, null, 2),
  );
};
const skipped = new Set([
  ".git",
  ".godot",
  "artifacts",
  "exports",
  "releases",
  "node_modules",
  ".venv",
  ".DS_Store",
]);
async function validate(row, project) {
  busy = true;
  const copy = path.join(root, "validation", row.id);
  await mkdir(path.dirname(copy), { recursive: true });
  try {
    if (!version) throw Error("Godot executable unavailable");
    const source = path.resolve(project.path);
    await access(path.join(source, "project.godot"));
    // No project scripts, hooks, game launch, or normal saves are executed.
    // Godot imports/parses an isolated snapshot in recovery mode.
    await cp(source, copy, {
      recursive: true,
      dereference: false,
      filter: async (p) => {
        if (
          path
            .relative(source, p)
            .split(path.sep)
            .some((s) => skipped.has(s))
        )
          return false;
        if ((await lstat(p)).isSymbolicLink())
          throw Error("Validation snapshot rejects symlinks");
        return true;
      },
    });
    if (row.cancelRequested)
      throw Error("Validation cancelled before Godot launch");
    const args = [
      "--headless",
      "--editor",
      "--recovery-mode",
      "--import",
      "--path",
      copy,
      "--log-file",
      path.join(copy, "validation-engine.log"),
    ];
    row.command = [godot, ...args];
    const child = spawn(godot, args, {
      shell: false,
      detached: true,
      env: {
        ...process.env,
        HOME: copy,
        XDG_DATA_HOME: path.join(copy, ".isolated-userdata"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    validationChildren.set(row.id, child);
    let timedOut = false;
    let limited = false;
    const kill = () => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, 120000);
    const capture = (chunk) => {
      row.output += String(chunk);
      if (row.output.length > 1000000) {
        row.output = row.output.slice(0, 1000000);
        limited = true;
        kill();
      }
    };
    child.stdout.setEncoding("utf8").on("data", capture);
    child.stderr.setEncoding("utf8").on("data", capture);
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    clearTimeout(timer);
    children.delete(child);
    validationChildren.delete(row.id);
    row.exitCode = code;
    if (timedOut) throw Error("Godot validation timed out after 120 seconds");
    if (limited) throw Error("Godot output exceeded 1 MB");
    if (
      code !== 0 ||
      /SCRIPT ERROR:|(?:^|\n)ERROR:|Parse Error:|Compilation failed/i.test(
        row.output,
      )
    )
      throw Error("Godot reported errors; inspect captured output");
    row.state = "completed";
  } catch (e) {
    row.state = row.cancelRequested ? "cancelled" : "failed";
    row.error = row.cancelRequested
      ? "Validation cancelled by owner"
      : e.message;
  } finally {
    row.finishedAt = new Date().toISOString();
    await persist(row);
    busy = false;
  }
}
const server = http.createServer(async (req, res) => {
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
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
      res.end(JSON.stringify(await codexStatus()));
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      res.end(
        JSON.stringify({
          godot: {
            status: version ? "available" : "not_configured",
            version,
            cancellation: true,
          },
          codex: {
            version: codexVersion || null,
            executionVerified: false,
            mode: "handoff_only",
          },
          hardware: { memoryTotal: os.totalmem(), cpu: os.cpus()[0]?.model },
        }),
      );
      return;
    }
    if (req.method === "GET" && url.pathname === "/validations") {
      res.end(JSON.stringify([...results.values()].reverse()));
      return;
    }
    const cancelMatch = url.pathname.match(
      /^\/validations\/([a-f0-9-]+)\/cancel$/,
    );
    if (req.method === "POST" && cancelMatch) {
      const row = results.get(cancelMatch[1]);
      if (!row) {
        res.writeHead(404);
        res.end(JSON.stringify({ error: "Validation not found" }));
        return;
      }
      if (row.state === "running") {
        row.cancelRequested = true;
        const child = validationChildren.get(row.id);
        if (child?.pid) {
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {}
          setTimeout(() => {
            if (validationChildren.has(row.id)) {
              try {
                process.kill(-child.pid, "SIGKILL");
              } catch {}
            }
          }, 1500).unref();
        }
      }
      res.end(JSON.stringify({ requested: true, state: row.state }));
      return;
    }
    if (req.method === "POST" && url.pathname === "/validations") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1000) throw Error("Request too large");
      }
      const input = JSON.parse(body);
      if (Object.keys(input).some((k) => k !== "projectId"))
        throw Error("Only projectId is accepted");
      const project = projects.find((p) => p.id === input.projectId);
      if (!project) throw Error("Project not allowlisted");
      if (busy) {
        res.writeHead(409);
        res.end(JSON.stringify({ error: "Godot validation already running" }));
        return;
      }
      const row = {
        id: randomUUID(),
        projectId: project.id,
        state: "running",
        exitCode: null,
        output: "",
        error: null,
        version,
        scope:
          "Headless editor import/parse in isolated snapshot, recovery mode; gameplay not tested",
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      results.set(row.id, row);
      busy = true;
      await persist(row);
      void validate(row, project);
      res.writeHead(202);
      res.end(JSON.stringify(row));
      return;
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: "Unknown operation" }));
  } catch (e) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: e.message }));
  }
});
server.listen(Number(process.env.BRIDGE_PORT || 4314), "127.0.0.1", () =>
  console.log(
    `Host bridge ready on 127.0.0.1:${process.env.BRIDGE_PORT || 4314}; Godot ${version || "unavailable"}; Codex metadata only. Token stored privately, never printed.`,
  ),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    for (const child of children) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }
    server.close(() => process.exit(0));
  });
