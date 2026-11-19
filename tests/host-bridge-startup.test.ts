import { expect, it } from "vitest";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

it("reports an occupied bridge port without a stack trace or disturbing the listener", async () => {
  const occupied = http.createServer((_req, res) =>
    res.end("existing listener"),
  );
  await new Promise<void>((resolve) =>
    occupied.listen(0, "127.0.0.1", resolve),
  );
  const port = (occupied.address() as { port: number }).port;
  const cwd = await mkdtemp(path.join(os.tmpdir(), "zarduk-bridge-startup-"));
  try {
    const failure = await promisify(execFile)(
      process.execPath,
      [path.resolve("scripts/host-bridge.mjs")],
      {
        cwd,
        env: { ...process.env, BRIDGE_PORT: String(port) },
        timeout: 5000,
      },
    ).then(
      () => {
        throw Error("Startup should fail on the occupied port");
      },
      (error) => error,
    );
    expect(failure.code).toBe(1);
    expect(failure.stderr).toContain(`127.0.0.1:${port} is already in use`);
    expect(failure.stderr).toContain("Ctrl+C");
    expect(failure.stderr).toContain("kill -TERM <PID>");
    expect(failure.stderr).not.toContain("Unhandled 'error'");
    expect(failure.stderr).not.toContain("node:events");
    const response = await fetch(`http://127.0.0.1:${port}`);
    expect(await response.text()).toBe("existing listener");
  } finally {
    await new Promise<void>((resolve, reject) =>
      occupied.close((error) => (error ? reject(error) : resolve())),
    );
    await rm(cwd, { recursive: true, force: true });
  }
});

it("Docker sandbox failure disables execution before any hosted CLI request", async () => {
  const { spawn } = await import("node:child_process");
  const { mkdir, writeFile, readFile, access } =
    await import("node:fs/promises");
  const listener = http.createServer();
  await new Promise<void>((resolve) =>
    listener.listen(0, "127.0.0.1", resolve),
  );
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const cwd = await mkdtemp(path.join(os.tmpdir(), "zarduk-docker-guard-"));
  const bin = path.join(cwd, "bin"),
    marker = path.join(cwd, "unexpected-execution");
  await mkdir(bin);
  await writeFile(
    path.join(bin, "codex"),
    '#!/bin/sh\ncase "$1" in\n--version) echo "codex-cli fixture";;\nlogin) echo "Not logged in" >&2; exit 1;;\nsandbox) echo "Fixture namespace denied" >&2; exit 1;;\n*) touch "$EXECUTION_MARKER"; exit 88;;\nesac\n',
    { mode: 0o755 },
  );
  const child = spawn(
    process.execPath,
    [path.resolve("scripts/host-bridge.mjs")],
    {
      cwd,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BRIDGE_RUNTIME: "docker",
        BRIDGE_PORT: String(port),
        EXECUTION_MARKER: marker,
      },
      stdio: "ignore",
    },
  );
  const closed = new Promise<void>((resolve) =>
    child.on("close", () => resolve()),
  );
  try {
    const url = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 5000;
    while (true) {
      try {
        await fetch(url + "/health");
        break;
      } catch {
        if (Date.now() > deadline) throw Error("Fixture startup timeout");
        await new Promise((r) => setTimeout(r, 20));
      }
    }
    const token = await readFile(
      path.join(cwd, "data/host-bridge/token"),
      "utf8",
    );
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    const status = await (
      await fetch(url + "/codex/status", { headers })
    ).json();
    expect(status.runtime).toBe("docker");
    expect(status.executionAvailable).toBe(false);
    expect(status.executionError).toContain("read-only command sandbox");
    const result = await fetch(url + "/codex/runs", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: crypto.randomUUID(),
        projectId: "workspace",
        prompt: "Fixture only",
        readOnly: true,
        approveCloudExecution: true,
      }),
    });
    expect(result.status).toBe(503);
    await expect(access(marker)).rejects.toThrow();
  } finally {
    child.kill("SIGTERM");
    await closed;
    await rm(cwd, { force: true, recursive: true });
  }
});
