import { subscriptionLimit } from "./opencode-session.js";
import { readFile } from "node:fs/promises";
import { Store } from "./store.js";
import { config } from "./config.js";
import { ndjson } from "./ndjson.js";
import { fileChanges, snapshotFiles, gitStatus } from "./files.js";
import { terminal, type Task } from "../../../packages/shared/src/types.js";
import { inference } from "./inference.js";
import { bridge } from "./bridge.js";
import { changedDiffs, textSnapshot } from "./diffs.js";
import type { ValidationResult } from "../../../packages/shared/src/types.js";
import { admission } from "./scheduler.js";
import { executionTaskPrompt, withRoleProfile } from "./specialist-context.js";
import { automation, gitOptions } from "./automation.js";
import { collectNotes } from "./project-notes.js";
import { readGuidance } from "./project-guidance.js";
import { organization } from "./organization.js";
import { swapTarget } from "../../../packages/shared/src/profile-swaps.js";
import type { FileChange } from "../../../packages/shared/src/types.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import { pinChatBody } from "./context-models.js";

const workerRecoveryReason =
  "Waiting for OpenCode to confirm the previous run stopped. Zarduk is retrying the stop check.";

export class TaskManager {
  private active: string | null = null;
  private currentRun: Promise<void> | null = null;
  private cancellation = new Set<string>();
  private shuttingDown = false;
  private analysisControllers = new Map<string, AbortController>();
  private checking = false;
  private wake?: ReturnType<typeof setTimeout>;
  private stopRecovery?: {
    taskId?: string;
    timer?: ReturnType<typeof setTimeout>;
  };
  constructor(
    private store: Store,
    private workerUrl = config.workerUrl,
  ) {
    inference.onFree = () => this.pump();
  }
  async worker(path: string, options: RequestInit = {}) {
    const headers = new Headers(options.headers);
    if (config.executionBackend === "opencode-v2")
      headers.set(
        "Authorization",
        `Bearer ${(await readFile(config.workerTokenFile(), "utf8")).trim()}`,
      );
    const response = await fetch(this.workerUrl + path, {
      ...options,
      headers,
      signal: options.signal || AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw new Error(
        `Worker ${response.status}: ${(await response.text()).slice(0, 500)}`,
      );
    return response;
  }
  async recover() {
    try {
      await this.recoverWorker();
    } catch (error) {
      if (config.executionBackend !== "opencode-v2") throw error;
      this.stopRecovery = {};
      this.store.event(
        null,
        "queue.recovery_pending",
        redactSecrets((error as Error).message),
      );
      this.waitForWorkerStop(this.stopRecovery);
    }
  }
  private async recoverWorker() {
    const response = await this.worker("/reset", {
      method: "POST",
      signal: AbortSignal.timeout(40000),
    });
    if (
      config.executionBackend === "opencode-v2" &&
      (await response.json()).stopped !== true
    )
      throw Error("Worker did not confirm the stop");
    if (this.shuttingDown || !this.store.db.isOpen) return;
    if (
      config.executionBackend !== "opencode-v2" &&
      this.store
        .tasks()
        .some(
          (t) =>
            t.provider === "cloud" &&
            (["connecting", "running"].includes(t.state) ||
              Boolean(t.error?.includes("Codex stop unconfirmed"))),
        )
    )
      await bridge("/codex/runs/reset", {});
    for (const task of this.store.tasks())
      if (task.state === "validating" && task.validation?.id) {
        try {
          await bridge(`/validations/${task.validation.id}/cancel`, {
            projectId: task.projectId,
          });
        } catch (e) {
          this.store.event(
            task.id,
            "validation.stop_unconfirmed",
            (e as Error).message,
          );
        }
      }
    if (!this.shuttingDown && this.store.db.isOpen) this.store.recover();
  }
  pump() {
    if (
      !this.store.db.isOpen ||
      this.active ||
      this.checking ||
      this.shuttingDown
    )
      return;
    if (this.stopRecovery) {
      this.waitForWorkerStop(this.stopRecovery);
      return;
    }
    if (inference.busy) return;
    this.reconcileDependencies();
    const candidates = this.store
      .tasksInStates("queued")
      .sort(
        (a, b) =>
          (b.priority ?? 50) - (a.priority ?? 50) ||
          a.createdAt.localeCompare(b.createdAt),
      )
      .filter(
        (t) =>
          t.provider === "local" || t.approvalDecision === "approved_execution",
      )
      .slice(0, 100);
    if (!candidates.length) return;
    this.checking = true;
    void (async () => {
      for (const task of candidates) {
        if (this.shuttingDown || this.active || inference.busy) break;
        if (this.store.task(task.id).state !== "queued") continue;
        try {
          const reason = await admission(this.store, task);
          if (this.shuttingDown) break;
          if (this.store.task(task.id).state !== "queued") continue;
          if (reason) {
            if (this.store.task(task.id).queueReason !== reason) {
              this.store.patch(task.id, { queueReason: reason });
              this.store.event(task.id, "scheduler.waiting", reason);
            }
            continue;
          }
          this.store.patch(task.id, { queueReason: null });
          if (inference.busy) break;
          this.start(task);
          break;
        } catch (e) {
          if (
            !this.shuttingDown &&
            this.store.task(task.id).state === "queued"
          ) {
            this.store.patch(task.id, { queueReason: (e as Error).message });
            this.store.transition(task.id, "blocked", (e as Error).message);
          }
        }
      }
    })().finally(() => {
      this.checking = false;
      if (
        !this.active &&
        !this.shuttingDown &&
        this.store
          .tasksInStates("queued")
          .some(
            (t) =>
              t.provider === "local" ||
              t.approvalDecision === "approved_execution",
          )
      ) {
        clearTimeout(this.wake);
        this.wake = setTimeout(() => this.pump(), 5000);
        this.wake.unref();
      }
    });
  }
  get queueHold() {
    return this.stopRecovery ? workerRecoveryReason : undefined;
  }

  private waitForWorkerStop(
    recovery: NonNullable<TaskManager["stopRecovery"]>,
  ) {
    for (const task of this.store.tasks()) {
      if (task.state === "queued" && task.queueReason !== workerRecoveryReason)
        this.store.patch(task.id, { queueReason: workerRecoveryReason });
    }
    if (recovery.timer) return;
    recovery.timer = setTimeout(async () => {
      try {
        if (recovery.taskId) await this.confirmWorkerStop(recovery.taskId);
        else await this.recoverWorker();
      } catch {
        recovery.timer = undefined;
        if (!this.shuttingDown && this.store.db.isOpen)
          this.waitForWorkerStop(recovery);
        return;
      }
      if (this.shuttingDown || !this.store.db.isOpen) return;
      this.stopRecovery = undefined;
      for (const task of this.store.tasks()) {
        if (task.queueReason === workerRecoveryReason)
          this.store.patch(task.id, { queueReason: null });
      }
      this.store.event(
        recovery.taskId ?? null,
        "queue.recovered",
        "OpenCode confirmed the run stopped. The execution queue can resume.",
      );
      this.pump();
    }, 5000);
    recovery.timer.unref();
  }

  private async confirmWorkerStop(id: string) {
    const response = await this.worker(
      `/runs/${this.store.task(id).localFallbackRunId || id}`,
      {
        method: "DELETE",
        signal: AbortSignal.timeout(40000),
      },
    );
    if ((await response.json()).stopped !== true)
      throw Error("Worker did not confirm the stop");
  }
  private start(task: Task) {
    this.active = task.id;
    const release = inference.acquire(
      task.provider === "cloud"
        ? "Approved Codex task"
        : task.executionTool === "godot"
          ? "Godot QA"
          : task.executionTool === "ollama"
            ? "Local task analysis"
            : "OpenCode coding",
      {
        allowsChat: task.provider === "cloud" || task.executionTool === "godot",
        cloud: task.provider === "cloud",
      },
    );
    this.currentRun = (
      task.provider === "cloud" && config.executionBackend !== "opencode-v2"
        ? this.executeCloud(task)
        : this.execute(task)
    )
      .catch((error) => {
        this.shuttingDown = true;
        this.store.event(
          task.id,
          "queue.error",
          `Queue stopped after internal error: ${(error as Error).message}`,
        );
      })
      .finally(() => {
        this.cancellation.delete(task.id);
        this.active = null;
        this.currentRun = null;
        release();
        this.pump();
      });
  }
  reconcileDependencies() {
    for (const task of this.store
      .tasksInStates("queued", "waiting_dependency")
      .reverse()) {
      if (!task.dependencies?.length) continue;
      const dependencies = task.dependencies.map((id) =>
        this.store.findTask(id),
      );
      const ready = dependencies.every((d) => d?.state === "completed");
      if (ready && task.state === "waiting_dependency") {
        this.store.patch(task.id, { error: null });
        this.store.transition(task.id, "queued", "All dependencies completed.");
      }
      if (!ready && task.state === "queued")
        this.store.transition(
          task.id,
          "waiting_dependency",
          "Waiting for dependencies to complete.",
        );
      const failed = dependencies.find(
        (d) => !d || ["failed", "cancelled", "interrupted"].includes(d.state),
      );
      if (!ready && (!dependencies.every(Boolean) || failed)) {
        const error =
          "Dependency unavailable or unsuccessful. Review dependencies; no automatic execution.";
        if (task.error !== error) {
          this.store.patch(task.id, { error });
          this.store.event(task.id, "dependency.blocked", error);
        }
      }
    }
  }
  async cancel(id: string) {
    const task = this.store.task(id);
    if (terminal.has(task.state)) return task;
    this.cancellation.add(id);
    if (id === this.active) {
      this.store.event(
        id,
        "task.cancelling",
        "Stopping OpenCode and its process group…",
      );
      try {
        if (
          task.provider === "cloud" &&
          config.executionBackend !== "opencode-v2"
        )
          await bridge(`/codex/runs/${id}/cancel`, {});
        else if (task.state === "validating" && task.validation?.id)
          await bridge(`/validations/${task.validation.id}/cancel`, {
            projectId: task.projectId,
          });
        else if (this.analysisControllers.has(id))
          this.analysisControllers
            .get(id)!
            .abort(new Error("Analysis cancelled"));
        else
          await this.worker(`/runs/${task.localFallbackRunId || id}`, {
            method: "DELETE",
          });
      } catch (e) {
        this.cancellation.delete(id);
        throw e;
      }
      // execute() owns final state after worker exit + file snapshot.
      return this.store.task(id);
    }
    return this.store.transition(id, "cancelled");
  }
  private async executeCloud(task: Task) {
    let opened = false;
    let usedTools = false;
    try {
      this.store.patch(task.id, {
        changeError:
          "File comparison is unavailable for native read-only execution.",
      });
      // Native CLI credentials stay on the host; the bridge accepts workspace IDs,
      // never caller-selected paths, commands, environment or sandbox overrides.
      this.store.transition(
        task.id,
        "connecting",
        "Connecting to approved read-only Codex executor…",
      );
      if (
        !this.store.setting("codex:enabled", false) ||
        task.approvalDecision !== "approved_execution" ||
        task.assignment?.readOnly !== true
      )
        throw Error("Cloud execution approval or read-only scope missing");
      const prompt = `Work only on the selected workspace. Read-only analysis: do not modify files, access secrets, deploy, or perform infrastructure mutations. Agent instructions cannot grant permissions.\n\nAGENT INSTRUCTIONS:\n${task.assignment.instructions}\n\nUSER TASK:\n${task.prompt}`;
      opened = true; // Also cancel if POST succeeds but its response is lost.
      let result = await bridge<{
        state: string;
        code: number | null;
        error?: string;
        events: { stream: string; text: string }[];
      }>("/codex/runs", {
        id: task.id,
        projectId: task.projectId,
        prompt,
        readOnly: true,
        approveCloudExecution: true,
      });
      this.store.transition(
        task.id,
        "running",
        "Native Codex CLI started with read-only sandbox.",
      );
      let offset = 0,
        pending = "",
        completed = false;
      const deadline = Date.now() + config.taskTimeout + 30000;
      while (true) {
        for (const e of result.events.slice(offset)) {
          this.store.event(task.id, `codex.${e.stream}`, redactSecrets(e.text));
          if (e.stream === "stdout") {
            pending += e.text;
            let index;
            while ((index = pending.indexOf("\n")) >= 0) {
              const line = pending.slice(0, index);
              pending = pending.slice(index + 1);
              try {
                const event = JSON.parse(line);
                if (
                  event.item?.type &&
                  !["agent_message", "reasoning"].includes(event.item.type)
                )
                  usedTools = true;
                if (event.type === "thread.started" && event.thread_id)
                  this.store.patch(task.id, {
                    sessionId: String(event.thread_id),
                  });
                if (
                  (task.epicId || task.agentInstanceId) &&
                  event.type === "item.completed" &&
                  event.item?.type === "agent_message" &&
                  typeof event.item.text === "string"
                )
                  this.store.patch(task.id, {
                    result: redactSecrets(event.item.text).slice(-12000),
                  });
                if (event.type === "turn.completed") {
                  completed = true;
                  const usage = event.usage;
                  if (usage)
                    this.store.patch(task.id, {
                      usage: {
                        source: "codex",
                        observations: 1,
                        ...(Number.isSafeInteger(usage.input_tokens) &&
                        usage.input_tokens >= 0
                          ? { inputTokens: usage.input_tokens }
                          : {}),
                        ...(Number.isSafeInteger(usage.output_tokens) &&
                        usage.output_tokens >= 0
                          ? { outputTokens: usage.output_tokens }
                          : {}),
                      },
                    });
                }
                if (event.type === "turn.failed" || event.type === "error")
                  throw Error(
                    redactSecrets(
                      String(
                        event.error?.message ||
                          event.message ||
                          "Codex reported a failed turn",
                      ),
                    ),
                  );
              } catch (e) {
                if (!(e instanceof SyntaxError)) throw e;
              }
            }
          }
        }
        offset = result.events.length;
        if (!["running", "connecting"].includes(result.state)) break;
        if (Date.now() > deadline) throw Error("Codex task deadline exceeded");
        if (this.cancellation.has(task.id) || this.shuttingDown)
          await bridge(`/codex/runs/${task.id}/cancel`, {});
        await new Promise((resolve) => setTimeout(resolve, 750));
        result = await bridge(`/codex/runs/${task.id}`);
      }
      this.store.patch(task.id, { exitCode: result.code });
      if (this.cancellation.has(task.id))
        this.store.transition(
          task.id,
          "cancelled",
          "Codex process group stopped.",
        );
      else if (this.shuttingDown)
        this.store.transition(
          task.id,
          "interrupted",
          "Backend stopped; no automatic cloud replay.",
        );
      else if (result.state === "completed" && result.code === 0 && completed)
        this.store.transition(
          task.id,
          "completed",
          "Codex read-only task completed. No file editing capability was granted.",
        );
      else throw Error(result.error || "Codex exited without a completed turn");
    } catch (e) {
      let stopped = !opened;
      if (opened)
        try {
          await bridge(`/codex/runs/${task.id}/cancel`, {});
          stopped = true;
        } catch {}
      if (
        stopped &&
        !usedTools &&
        !this.cancellation.has(task.id) &&
        !this.shuttingDown &&
        subscriptionLimit(e) &&
        automation(this.store).localFallback
      ) {
        this.continueLocally(task, false);
        return;
      }
      const error = `${(e as Error).message}${stopped ? "" : " — Codex stop unconfirmed; queue halted."}`;
      if (!stopped) this.shuttingDown = true;
      this.store.patch(task.id, { error });
      if (!terminal.has(this.store.task(task.id).state))
        this.store.transition(
          task.id,
          this.cancellation.has(task.id) && stopped ? "cancelled" : "failed",
          error,
        );
    }
  }
  private async execute(task: Task) {
    let before: Map<string, string> | undefined;
    let beforeText = new Map<string, string>();
    let runOpened = false;
    const project = config.projects.find((p) => p.id === task.projectId)!;
    try {
      this.store.transition(
        task.id,
        "connecting",
        task.executionTool === "godot"
          ? "Connecting to native Godot validator…"
          : task.executionTool === "ollama"
            ? "Connecting to local Ollama for analysis…"
            : "Opening the selected project and starting OpenCode…",
      );
      if (task.executionTool === "godot") {
        await this.validateTask(task);
        this.store.transition(
          task.id,
          this.shuttingDown
            ? "interrupted"
            : this.cancellation.has(task.id)
              ? "cancelled"
              : "completed",
          "QA validation finished. See linked engine report.",
        );
        return;
      }
      if (
        task.executionTool === "ollama" &&
        config.executionBackend !== "opencode-v2"
      ) {
        await this.analyze(task);
        this.store.transition(
          task.id,
          this.shuttingDown
            ? "interrupted"
            : this.cancellation.has(task.id)
              ? "cancelled"
              : "completed",
          "Direct local analysis finished; no file editing tool was used.",
        );
        return;
      }
      this.store.patch(task.id, { preRunGit: await gitStatus(project) });
      try {
        before = await snapshotFiles(project, {
          allowSymlinks: task.assignment?.permissions.tools === "project",
        });
        beforeText = await textSnapshot(project, before);
      } catch (e) {
        if (task.assignment?.permissions.tools !== "project") throw e;
        before = undefined;
        const message = `File comparison unavailable: ${(e as Error).message}. Project execution can continue; review files through Git/checkpoint.`;
        this.store.patch(task.id, { changeError: message });
        this.store.event(task.id, "files.snapshot_unavailable", message);
      }
      if (this.cancellation.has(task.id)) {
        this.store.transition(task.id, "cancelled");
        return;
      }
      const response = await this.worker("/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: task.localFallbackRunId || task.id,
          projectId: task.projectId,
          ...(config.executionBackend === "opencode-v2"
            ? {
                provider: task.provider,
                approveCloudExecution:
                  task.provider === "cloud" &&
                  task.approvalDecision === "approved_execution",
                // Ask for lasting project notes at the end of the report.
                projectNotes: automation(this.store).learnNotes,
              }
            : {}),
          prompt: executionTaskPrompt(task),
          agentId: task.agentId,
          checkpoint: task.checkpoint,
          model: task.model,
          projectAgentId: task.projectAgentId,
          ...(task.assignment ? { assignment: task.assignment } : {}),
        }),
        signal: AbortSignal.timeout(config.taskTimeout + 30000),
      });
      runOpened = true;
      if (this.shuttingDown || this.cancellation.has(task.id))
        await this.worker(`/runs/${task.localFallbackRunId || task.id}`, {
          method: "DELETE",
        });
      let retryLocal = false;
      let usedCloudTools = false;
      let gotExit = false;
      let code: number | null = null;
      let failure: string | null = null;
      let stdout = "";
      let sawFinish = false;
      const assistantText = new Map<string | number, string>();
      const line = (value: string) => {
        if (!value.trim()) return;
        try {
          const event = JSON.parse(value);
          if (event.sessionID)
            this.store.patch(task.id, { sessionId: String(event.sessionID) });
          if (event.type === "error")
            failure = JSON.stringify(event.error || event).slice(0, 2000);
          if (event.type === "step_finish")
            sawFinish = event.part?.reason === "stop";
          if (
            (task.epicId || task.agentInstanceId) &&
            event.type === "text" &&
            event.part?.type !== "tool" &&
            typeof event.part?.text === "string"
          ) {
            assistantText.set(
              event.part.key ?? assistantText.size,
              redactSecrets(event.part.text).slice(-12000),
            );
            if (assistantText.size > 12)
              assistantText.delete(assistantText.keys().next().value!);
          }
          if (event.type === "step_finish" && event.part?.tokens) {
            const t = event.part.tokens,
              old = this.store.task(task.id).usage;
            this.store.patch(task.id, {
              usage: {
                source: "opencode",
                observations: (old?.observations || 0) + 1,
                ...(Number.isSafeInteger(t.input) && t.input >= 0
                  ? { inputTokens: (old?.inputTokens || 0) + t.input }
                  : old?.inputTokens !== undefined
                    ? { inputTokens: old.inputTokens }
                    : {}),
                ...(Number.isSafeInteger(t.output) && t.output >= 0
                  ? { outputTokens: (old?.outputTokens || 0) + t.output }
                  : old?.outputTokens !== undefined
                    ? { outputTokens: old.outputTokens }
                    : {}),
                ...(Number.isSafeInteger(t.reasoning) && t.reasoning >= 0
                  ? {
                      reasoningTokens:
                        (old?.reasoningTokens || 0) + t.reasoning,
                    }
                  : old?.reasoningTokens !== undefined
                    ? { reasoningTokens: old.reasoningTokens }
                    : {}),
              },
            });
          }
          this.store.event(task.id, `opencode.${event.type || "event"}`, value);
        } catch {
          this.store.event(task.id, "stdout", value);
        }
      };
      if (!response.body) throw new Error("Worker did not return a stream");
      for await (const event of ndjson(response.body)) {
        if (
          event.type === "cloud_limit" &&
          task.provider === "cloud" &&
          config.executionBackend === "opencode-v2"
        ) {
          // Continuing locally is the owner's choice (Settings). With it on,
          // a run that already used tools continues too: the local agent
          // picks up from the files as they are.
          const allowed = automation(this.store).localFallback;
          usedCloudTools = event.retryLocal !== true;
          retryLocal = allowed;
          if (!allowed) {
            failure = usedCloudTools
              ? "Cloud usage limit reached after tool use. Review the partial run before continuing in Local, or turn on “Continue on the local model” in Settings & Connectors."
              : "Cloud usage limit reached before any work started. Retry in Local, or turn on “Continue on the local model” in Settings & Connectors.";
            this.store.event(task.id, "provider.fallback", failure);
          }
        }
        if (event.type === "started") {
          if (this.store.task(task.id).state === "connecting")
            this.store.transition(
              task.id,
              "running",
              "OpenCode execution started.",
            );
          this.store.patch(task.id, { pid: event.pid || null });
          // A run continued locally keeps the checkpoint from before the
          // Cloud part, so a revert undoes the whole task.
          if (
            event.checkpointRef &&
            !(task.localFallbackRunId && task.checkpointRef)
          ) {
            this.store.patch(task.id, {
              checkpointRef: String(event.checkpointRef),
            });
            this.store.event(
              task.id,
              "git.checkpoint",
              `Pre-run checkpoint: ${event.checkpointRef}`,
            );
          }
          this.store.event(
            task.id,
            "worker.started",
            event.sessionID
              ? `OpenCode session ${event.sessionID}`
              : `OpenCode process ${event.pid ?? "unknown"}`,
          );
        }
        if (event.type === "worker_error") {
          failure = String(event.message);
          if (event.stopUnconfirmed) throw Error(failure);
          this.store.event(task.id, "stderr", failure);
        }
        if (event.type === "output") {
          if (event.stream === "stderr")
            this.store.event(task.id, "stderr", String(event.text));
          else {
            stdout += String(event.text);
            let index: number;
            while ((index = stdout.indexOf("\n")) >= 0) {
              line(stdout.slice(0, index));
              stdout = stdout.slice(index + 1);
            }
            if (stdout.length > 1024 * 1024)
              throw new Error("OpenCode event exceeded 1 MB");
          }
        }
        if (event.type === "exit") {
          gotExit = true;
          code = event.code;
          if (event.timedOut) failure = "Task timeout exceeded";
          if (event.overflow) failure = "Output limit exceeded";
        }
      }
      if (stdout.trim()) line(stdout);
      if (assistantText.size)
        this.store.patch(task.id, {
          result: [...assistantText.values()].join("\n\n").slice(-12000),
        });
      if (!gotExit)
        throw new Error("Worker stream disconnected before process exit");
      this.store.patch(task.id, { exitCode: code });
      if (before) await this.recordChanges(task, before, beforeText);
      if (this.shuttingDown)
        this.store.transition(
          task.id,
          "interrupted",
          "Backend stopped during execution. Partial changes preserved; no automatic replay.",
        );
      else if (this.cancellation.has(task.id))
        this.store.transition(
          task.id,
          "cancelled",
          "OpenCode stopped. Any partial edits are preserved.",
        );
      else if (retryLocal && code === 1 && !failure) {
        this.continueLocally(task, usedCloudTools);
      } else if (code === 0 && !failure && sawFinish) {
        if (task.validateAfter) await this.validateTask(task);
        await this.commitFinished(task);
        await this.collectProjectNotes(task.id);
        this.store.transition(
          task.id,
          this.shuttingDown
            ? "interrupted"
            : this.cancellation.has(task.id)
              ? "cancelled"
              : "completed",
          task.validateAfter
            ? "Execution and linked validation completed."
            : "OpenCode session ended. Review the response and file changes to verify the outcome.",
        );
      } else {
        failure ||=
          code === 0
            ? "OpenCode exited without a completed step"
            : `OpenCode exited with code ${code}`;
        this.store.patch(task.id, { error: failure });
        this.store.transition(task.id, "failed", failure);
      }
    } catch (error) {
      // On connection loss, stop the actual run before reporting a terminal state.
      let stopConfirmed = !runOpened;
      try {
        await this.confirmWorkerStop(task.id);
        stopConfirmed = true;
      } catch {
        stopConfirmed = false;
      }
      if (before && stopConfirmed) {
        await this.recordChanges(task, before, beforeText);
      } else {
        this.store.patch(task.id, {
          changeError: stopConfirmed
            ? "File comparison unavailable: pre-run snapshot failed."
            : "File comparison unavailable: worker stop is unconfirmed.",
        });
      }
      // The worker refused before opening the run because it's about to
      // restart to register this model: nothing ran, so queue it again.
      if (
        !runOpened &&
        stopConfirmed &&
        !this.shuttingDown &&
        !this.cancellation.has(task.id) &&
        /restarts automatically to register/.test((error as Error).message)
      ) {
        this.store.patch(task.id, {
          queueReason:
            "Waiting for the OpenCode worker to register this model; it restarts automatically and the task starts after.",
        });
        this.store.transition(
          task.id,
          "queued",
          "Worker is registering the model; the task will start automatically.",
        );
        clearTimeout(this.wake);
        this.wake = setTimeout(() => this.pump(), 15000);
        return;
      }
      const message = `${(error as Error).message}${stopConfirmed ? "" : " — worker stop unconfirmed; execution paused while Zarduk checks the stopped run."}`;
      this.store.patch(task.id, { error: message });
      if (!stopConfirmed && !this.shuttingDown)
        this.stopRecovery = { taskId: task.id };
      if (!terminal.has(this.store.task(task.id).state))
        this.store.transition(
          task.id,
          this.shuttingDown && stopConfirmed
            ? "interrupted"
            : this.cancellation.has(task.id) && stopConfirmed
              ? "cancelled"
              : "failed",
          message,
        );
    }
  }
  /**
   * Opt-in (Settings): a Cloud run stopped at its usage limit, so run the
   * task on the local model. A large library profile is replaced by its
   * compact local edition, which leaves a small model room for the files.
   */
  private continueLocally(task: Task, resumed: boolean) {
    const org = organization(this.store);
    const current = org.templates.find(
      (t) => t.id === task.assignment?.templateId,
    );
    const compact = current && swapTarget(current, "local", org.templates);
    this.store.queueLocalFallback(task.id, {
      resumed,
      ...(task.assignment && compact
        ? {
            assignment: {
              ...task.assignment,
              templateId: compact.id,
              templateVersion: compact.version,
              instructions: withRoleProfile(
                task.assignment.instructions,
                redactSecrets(compact.instructions),
              ),
            },
          }
        : {}),
    });
    if (compact)
      this.store.event(
        task.id,
        "provider.fallback",
        `The local run uses the compact ${compact.name} profile instead of ${current!.name}.`,
      );
  }
  /** Keep lasting facts the agent reported as suggestions for AGENTS.md. */
  private async collectProjectNotes(id: string) {
    try {
      if (!automation(this.store).learnNotes) return;
      const task = this.store.task(id);
      const project = config.projects.find((p) => p.id === task.projectId);
      if (!project || !task.result) return;
      const added = collectNotes(
        this.store,
        task,
        (await readGuidance(project)).markdown,
      );
      if (added)
        this.store.event(
          id,
          "guidance.suggested",
          `${task.assignment?.instanceName || "The agent"} suggested ${added} project note${added === 1 ? "" : "s"} for AGENTS.md. Review them in Settings & Connectors → Project guidance.`,
        );
    } catch {
      /* suggestions are a convenience; never fail a finished task for them */
    }
  }
  /**
   * After a successful run: commit the task's file changes, or hold them for
   * the owner under History, as Settings say. A commit that cannot be made
   * never fails the task; the changes simply stay uncommitted.
   */
  private async commitFinished(task: Task) {
    if (config.executionBackend !== "opencode-v2") return;
    const { commitMode } = automation(this.store);
    const current = this.store.task(task.id);
    if (commitMode === "off" || !current.changes.length) return;
    if (commitMode === "review") {
      this.store.patch(task.id, { commitState: "pending" });
      this.store.event(
        task.id,
        "git.commit_pending",
        `${current.changes.length} changed file(s) wait for your review under History before they are committed.`,
      );
      return;
    }
    await this.commit(task.id).catch(() => undefined);
  }
  /**
   * Commit a finished task's changes through the worker.
   * - `force`: the owner chose Commit under History, so the project's check
   *   command is not run again.
   * - `revert`: the owner reverted the task; commit the restored files as a
   *   revert of the task's commit.
   */
  async commit(id: string, mode: { force?: boolean; revert?: boolean } = {}) {
    const task = this.store.task(id);
    const epic = task.epicId ? this.store.findTask(task.epicId) : undefined;
    const options = gitOptions(this.store, task.projectId);
    const agent = task.assignment?.instanceName || "Zarduk agent";
    const title = `${task.title.replace(/\s+/g, " ").slice(0, 72)}${task.reference ? ` (${task.reference})` : ""}`;
    const subject = mode.revert ? `Revert "${title}"` : title;
    // An epic's stages go to one branch, so the branch you were on stays as
    // it was until you sign the epic off.
    const branch =
      epic?.epic?.branch ||
      (options.epicBranches && epic?.reference
        ? `zarduk/${epic.reference.toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}`
        : undefined);
    const check = mode.force || mode.revert ? "" : options.check;
    try {
      const response = await this.worker("/projects/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: task.projectId,
          paths: task.changes.map((change) => change.path),
          author: mode.revert ? "Zarduk" : agent,
          ...(check ? { check } : {}),
          ...(branch ? { branch } : {}),
          message: [
            subject,
            "",
            ...(mode.revert && task.commitHash
              ? [`This reverts commit ${task.commitHash}.`]
              : []),
            ...(task.reference ? [`Task: ${task.reference}`] : []),
            ...(epic?.reference ? [`Epic: ${epic.reference}`] : []),
            ...(mode.revert ? [] : [`Agent: ${agent}`, `Model: ${task.model}`]),
          ].join("\n"),
        }),
        signal: AbortSignal.timeout(check ? 780000 : 150000),
      });
      const result = (await response.json()) as {
        commit: string | null;
        files: number;
        base?: string;
        check?: { passed: boolean; output: string };
      };
      if (epic?.epic && branch && result.commit && !epic.epic.branch)
        this.store.patch(epic.id, {
          epic: { ...epic.epic, branch, baseBranch: result.base },
        });
      if (mode.revert) {
        if (result.commit)
          this.store.patch(id, { revertCommitHash: result.commit });
        this.store.event(
          id,
          "git.reverted",
          result.commit
            ? `Committed the revert as ${result.commit.slice(0, 10)}: ${subject}`
            : "The revert left nothing to commit.",
        );
        return this.store.task(id);
      }
      if (result.check && !result.check.passed) {
        this.store.patch(id, {
          commitState: "pending",
          commitCheck: {
            command: check,
            output: redactSecrets(result.check.output),
          },
        });
        this.store.event(
          id,
          "git.commit_pending",
          `The check “${check}” did not pass, so the changes were not committed. They wait under History for your decision.`,
        );
        return this.store.task(id);
      }
      this.store.patch(id, {
        commitState: result.commit ? "committed" : "skipped",
        ...(result.commit ? { commitHash: result.commit } : {}),
      });
      this.store.event(
        id,
        "git.committed",
        result.commit
          ? `Committed ${result.files} file(s) as ${result.commit.slice(0, 10)}${branch ? ` on ${branch}` : ""}: ${subject}`
          : "Nothing to commit: the changed files match the last commit or are ignored by Git.",
      );
    } catch (error) {
      if (!mode.revert) this.store.patch(id, { commitState: "failed" });
      this.store.event(
        id,
        "git.commit_failed",
        `${mode.revert ? "The revert was not committed" : "The changes were not committed"} and stay in the working tree: ${(error as Error).message}`,
      );
      throw error;
    }
    return this.store.task(id);
  }
  /** The owner signed an epic off: merge its branch back where it started. */
  async mergeEpic(id: string) {
    const task = this.store.findTask(id);
    const epic = task?.epic;
    if (!task || !epic?.branch || !epic.baseBranch || epic.mergedCommit) return;
    try {
      const response = await this.worker("/projects/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: task.projectId,
          branch: epic.branch,
          base: epic.baseBranch,
          message: `Merge ${task.reference || "epic"}: ${task.title.replace(/\s+/g, " ").slice(0, 80)}`,
        }),
        signal: AbortSignal.timeout(150000),
      });
      const { commit } = (await response.json()) as { commit: string };
      this.store.patch(id, {
        epic: { ...this.store.task(id).epic!, mergedCommit: commit },
      });
      this.store.event(
        id,
        "git.merged",
        `Merged ${epic.branch} into ${epic.baseBranch} as ${commit.slice(0, 10)}. The branch is kept.`,
      );
    } catch (error) {
      this.store.event(
        id,
        "git.merge_failed",
        `${epic.branch} was not merged into ${epic.baseBranch}; merge it yourself when ready. ${(error as Error).message}`,
      );
    }
  }
  private async recordChanges(
    task: Task,
    before: Map<string, string>,
    beforeText = new Map<string, string>(),
  ) {
    try {
      const changes = fileChanges(
        before,
        await snapshotFiles(
          config.projects.find((p) => p.id === task.projectId)!,
          { allowSymlinks: task.assignment?.permissions.tools === "project" },
        ),
      );
      const diffs = await changedDiffs(
        config.projects.find((p) => p.id === task.projectId)!,
        changes,
        beforeText,
      );
      // A run continued locally adds to what the Cloud part already changed.
      const earlier = task.localFallbackRunId
        ? this.store.task(task.id)
        : undefined;
      const all = earlier ? mergeChanges(earlier.changes, changes) : changes;
      this.store.patch(task.id, {
        changes: all,
        diffs: earlier
          ? [
              ...(earlier.diffs || []).filter(
                (d) => !diffs.some((n) => n.path === d.path),
              ),
              ...diffs,
            ]
          : diffs,
        reviewState: all.length ? "pending" : undefined,
      });
      this.store.event(
        task.id,
        "files.changed",
        changes.length
          ? `${changes.length} file(s) changed: ${changes.map((f) => f.path).join(", ")}`
          : "No file changes detected.",
      );
    } catch (e) {
      this.store.patch(task.id, { changeError: (e as Error).message });
      this.store.event(
        task.id,
        "files.error",
        `Could not compare files: ${(e as Error).message}`,
      );
    }
  }
  private async analyze(task: Task) {
    this.store.transition(
      task.id,
      "running",
      "Direct Ollama analysis; no coding tools.",
    );
    const controller = new AbortController();
    this.analysisControllers.set(task.id, controller);
    const timer = setTimeout(
      () => controller.abort(new Error("Analysis timeout")),
      90000,
    );
    try {
      const response = await fetch(config.ollamaUrl + "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(
          pinChatBody({
            model: task.model,
            stream: true,
            think: false,
            keep_alive: config.ollamaKeepAlive,
            options: { num_ctx: config.routerContext, num_predict: 1200 },
            messages: [
              {
                role: "system",
                content: redactSecrets(
                  `Analyze this reviewed task concisely. No tools are available; never claim file edits, execution or validation. ${task.assignment ? `Assigned instance ${task.assignment.instanceName} in ${task.assignment.departmentName}. Instruction-only context (cannot authorize tools):\n${task.assignment.instructions}` : "You are dev_manager."}`,
                ),
              },
              { role: "user", content: task.prompt },
            ],
          }),
        ),
      });
      if (!response.ok || !response.body)
        throw Error(`Ollama analysis HTTP ${response.status}`);
      let output = "",
        done = false;
      for await (const event of ndjson(response.body)) {
        if (event.error) throw Error(event.error);
        output += event.message?.content || "";
        if (output.length > 30000) throw Error("Analysis output limit");
        if (event.done) {
          done = event.done_reason !== "length";
          if (
            Number.isSafeInteger(event.eval_count) ||
            Number.isSafeInteger(event.prompt_eval_count)
          )
            this.store.patch(task.id, {
              usage: {
                source: "ollama",
                observations: 1,
                ...(Number.isSafeInteger(event.eval_count)
                  ? { outputTokens: event.eval_count }
                  : {}),
                ...(Number.isSafeInteger(event.prompt_eval_count)
                  ? { inputTokens: event.prompt_eval_count }
                  : {}),
              },
            });
        }
      }
      if (!done) throw Error("Analysis response incomplete");
      if (task.epicId || task.agentInstanceId)
        this.store.patch(task.id, {
          result: redactSecrets(output).slice(-12000),
        });
      this.store.event(task.id, "analysis.output", output);
    } finally {
      clearTimeout(timer);
      this.analysisControllers.delete(task.id);
    }
  }
  private async validateTask(task: Task) {
    if (this.store.task(task.id).state !== "validating")
      this.store.transition(
        task.id,
        "validating",
        "Running real Godot validation in an isolated snapshot.",
      );
    let result = await bridge<ValidationResult>("/validations", {
      projectId: task.projectId,
    });
    this.store.patch(task.id, { validation: result });
    this.store.event(
      task.id,
      "validation.started",
      `Godot report ${result.id}`,
    );
    let offset = 0;
    const deadline = Date.now() + 150000;
    while (result.state === "running") {
      if (Date.now() > deadline) {
        await bridge(`/validations/${result.id}/cancel`, {
          projectId: task.projectId,
        });
        throw Error("Validation timeout; cancellation requested");
      }
      if (this.cancellation.has(task.id))
        await bridge(`/validations/${result.id}/cancel`, {
          projectId: task.projectId,
        });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const reports = await bridge<ValidationResult[]>("/validations");
      const next = reports.find((r) => r.id === result.id);
      if (!next) throw Error("Godot validation report disappeared");
      result = next;
      if (result.output.length > offset) {
        this.store.event(
          task.id,
          "validation.output",
          result.output.slice(offset),
        );
        offset = result.output.length;
      }
      this.store.patch(task.id, { validation: result });
    }
    this.store.event(
      task.id,
      `validation.${result.state}`,
      `Godot ${result.state}; exit ${result.exitCode ?? "unavailable"}. ${result.scope}`,
    );
    if (result.state === "cancelled") {
      this.cancellation.add(task.id);
      return;
    }
    if (result.state !== "completed")
      throw Error(result.error || "Godot validation failed");
  }
  async shutdown() {
    this.shuttingDown = true;
    clearTimeout(this.wake);
    clearTimeout(this.stopRecovery?.timer);
    for (const controller of this.analysisControllers.values())
      controller.abort(new Error("Server shutting down"));
    const task = this.active ? this.store.task(this.active) : undefined;
    if (
      task?.provider === "cloud" &&
      config.executionBackend !== "opencode-v2"
    ) {
      try {
        await bridge(`/codex/runs/${task.id}/cancel`, {});
      } catch (e) {
        this.store.event(
          task.id,
          "codex.stop_unconfirmed",
          (e as Error).message,
        );
      }
    } else if (task?.state === "validating" && task.validation?.id) {
      try {
        await bridge(`/validations/${task.validation.id}/cancel`, {
          projectId: task.projectId,
        });
      } catch (e) {
        this.store.event(
          task.id,
          "validation.stop_unconfirmed",
          (e as Error).message,
        );
      }
    }
    await this.worker("/reset", { method: "POST" });
    if (
      config.executionBackend !== "opencode-v2" &&
      (this.store.setting("codex:enabled", false) ||
        this.store
          .tasks()
          .some(
            (t) =>
              t.provider === "cloud" &&
              ["connecting", "running"].includes(t.state),
          ))
    )
      await bridge("/codex/runs/reset", {});
    await this.currentRun;
  }
}

/** Changes of a continued run on top of the earlier part's, by path. */
export function mergeChanges(earlier: FileChange[], later: FileChange[]) {
  const merged = new Map(earlier.map((change) => [change.path, change]));
  for (const change of later) {
    const before = merged.get(change.path);
    if (before?.kind === "added" && change.kind === "deleted")
      merged.delete(change.path);
    else if (before?.kind === "added") merged.set(change.path, before);
    else if (before?.kind === "deleted" && change.kind === "added")
      merged.set(change.path, { path: change.path, kind: "modified" });
    else merged.set(change.path, change);
  }
  return [...merged.values()].sort((a, b) => a.path.localeCompare(b.path));
}
