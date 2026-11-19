import { spawn } from "node:child_process";
import { readFile, realpath, writeFile, rename } from "node:fs/promises";
import path from "node:path";

// Native execution is deliberately limited to read-only tasks. The owner must
// enable the connector and separately approve each immutable task in the API.
export class CodexExecutor {
  constructor(root, launch = spawn, timeout = 600000) {
    this.root = root;
    this.launch = launch;
    this.timeout = timeout;
    this.runs = new Map();
    this.active = null;
  }
  async init() {
    try {
      const old = JSON.parse(
        await readFile(path.join(this.root, "codex-runs.json"), "utf8"),
      );
      for (const r of old) {
        if (["running", "connecting", "unconfirmed"].includes(r.state)) {
          r.state = "unconfirmed";
          this.active = "unconfirmed";
        }
        this.runs.set(r.id, { ...r, events: [] });
      }
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  async save() {
    // Tombstones prevent duplicate hosted execution after a reconnect/restart.
    const data = JSON.stringify(
      [...this.runs.values()].map(({ id, projectId, state, code }) => ({
        id,
        projectId,
        state,
        code,
      })),
    );
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      const target = path.join(this.root, "codex-runs.json");
      await writeFile(target + ".tmp", data, { mode: 0o600 });
      await rename(target + ".tmp", target);
    });
    await this.saving;
  }
  view(id) {
    const r = this.runs.get(id);
    if (!r) throw Object.assign(Error("Unknown Codex run"), { status: 404 });
    return {
      id: r.id,
      state: r.state,
      code: r.code ?? null,
      events: r.events,
      error: r.error || null,
    };
  }
  async start(input) {
    if (
      !input ||
      Object.keys(input).some(
        (k) =>
          ![
            "id",
            "projectId",
            "prompt",
            "approveCloudExecution",
            "readOnly",
          ].includes(k),
      ) ||
      !/^[0-9a-f-]{36}$/.test(input.id) ||
      input.approveCloudExecution !== true ||
      input.readOnly !== true ||
      typeof input.prompt !== "string" ||
      !input.prompt.trim() ||
      input.prompt.length > 50000
    )
      throw Object.assign(
        Error("Explicit approval and read-only scope required"),
        { status: 400 },
      );
    if (this.runs.has(input.id))
      throw Object.assign(
        Error("Run already submitted; automatic replay denied"),
        { status: 409 },
      );
    if (this.active)
      throw Object.assign(Error("Codex is busy"), { status: 409 });
    // Reserve before asynchronous path checks; concurrent starts cannot race.
    this.active = input.id;
    try {
      const projects = JSON.parse(
        process.env.BRIDGE_PROJECTS_JSON ||
          (await readFile(path.join(this.root, "projects.json"), "utf8")),
      );
      const p = projects.find((p) => p.id === input.projectId);
      if (!p || !path.isAbsolute(p.path))
        throw Error("Workspace is not configured on the host");
      const cwd = await realpath(p.path);
      if (this.runs.has(input.id))
        throw Object.assign(Error("Run was cancelled before launch"), {
          status: 409,
        });
      const run = {
        id: input.id,
        projectId: input.projectId,
        state: "connecting",
        events: [],
        bytes: 0,
        code: null,
      };
      this.runs.set(run.id, run);
      await this.save();
      if (run.cancelled) {
        this.active = null;
        return this.view(run.id);
      }
      const args = [
        "exec",
        "--json",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "-c",
        'default_permissions="zarduk-readonly"',
        "-c",
        'permissions.zarduk-readonly.filesystem={":minimal"="read",":workspace_roots"={"."="read","**/.env"="deny","**/.env.*"="deny","**/.aws"="deny","**/.codex"="deny"}}',
        "-c",
        "permissions.zarduk-readonly.network.enabled=false",
        "-c",
        'approval_policy="never"',
        "-c",
        'shell_environment_policy.inherit="none"',
        "--cd",
        cwd,
        "-",
      ];
      const child = this.launch("codex", args, {
        cwd,
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          ...(process.env.CODEX_HOME
            ? { CODEX_HOME: process.env.CODEX_HOME }
            : {}),
          LANG: "en_US.UTF-8",
        },
      });
      run.child = child;
      run.state = "running";
      const append = (stream, data) => {
        run.bytes += Buffer.byteLength(data);
        if (run.bytes > 1024 * 1024) {
          run.error = "Codex output limit exceeded";
          this.stop(run);
          return;
        }
        run.events.push({ stream, text: data.toString() });
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d) => append("stdout", d));
      child.stderr.on("data", (d) => append("stderr", d));
      child.stdin.on("error", () => {});
      child.stdin.end(input.prompt);
      const timer = setTimeout(() => {
        run.error = "Codex timeout exceeded";
        this.stop(run);
      }, this.timeout);
      timer.unref?.();
      run.finished = new Promise((resolve) => {
        let finished = false;
        const finish = (code, error) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          clearTimeout(run.killTimer);
          run.code = code;
          run.error ||= error;
          run.state = run.cancelled
            ? "cancelled"
            : run.error || code !== 0
              ? "failed"
              : "completed";
          delete run.child;
          if (this.active === run.id) this.active = null;
          void this.save()
            .then(resolve)
            .catch(() => {
              this.active = "journal-error";
              resolve();
            });
        };
        child.on("error", (e) =>
          finish(null, `Codex could not start: ${e.code || "spawn error"}`),
        );
        child.on("close", (code) => finish(code));
      });
      return this.view(run.id);
    } catch (e) {
      this.active = null;
      throw e;
    }
  }
  stop(run) {
    if (!run.child) return;
    const signal = (name) => {
      try {
        process.kill(-run.child.pid, name);
      } catch {
        try {
          run.child.kill(name);
        } catch {}
      }
    };
    signal("SIGTERM");
    if (!run.killTimer) {
      run.killTimer = setTimeout(() => signal("SIGKILL"), 2000);
      run.killTimer.unref?.();
    }
  }
  async cancel(id) {
    const r = this.runs.get(id);
    if (!r) {
      this.runs.set(id, { id, state: "cancelled", events: [], code: null });
      await this.save();
      return { stopped: true };
    }
    if (!r.child && r.state === "connecting") {
      r.cancelled = true;
      r.state = "cancelled";
      await this.save();
    }
    if (r.child) {
      r.cancelled = true;
      this.stop(r);
      await r.finished;
    }
    return this.view(id);
  }
  async reset() {
    if (this.active === "unconfirmed" || this.active === "journal-error")
      throw Object.assign(
        Error(
          "Prior Codex process stop is unconfirmed. Verify and stop the prior process on the host before clearing its journal; automatic replay is disabled.",
        ),
        { status: 409 },
      );
    if (this.active && !this.runs.has(this.active))
      await this.cancel(this.active);
    for (const r of this.runs.values())
      if (r.child || r.state === "connecting") await this.cancel(r.id);
    return { stopped: true };
  }
}
