import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { CodexExecutor } from "./codex-executor.mjs";
import { codexStatus } from "./codex-status.mjs";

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
