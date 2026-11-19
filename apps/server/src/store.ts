import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { canonicalDev } from "../../../packages/shared/src/devs.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import type { StudioPlan } from "../../../packages/shared/src/types.js";
import type { ConversationPost } from "../../../packages/shared/src/conversations.js";
import {
  canTransition,
  terminal,
  type ChatMessage,
  type StudioEvent,
  type Task,
  type TaskInput,
  type TaskState,
} from "../../../packages/shared/src/types.js";

export class Store {
  db: DatabaseSync;
  onEvent?: (event: StudioEvent) => void;
  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, kind TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_task ON events(task_id,id);
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS conversation_posts (
        id TEXT PRIMARY KEY, department_id TEXT NOT NULL, project_id TEXT NOT NULL,
        epic_id TEXT NOT NULL, state TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS conversation_scope ON conversation_posts(department_id, project_id, epic_id);
      CREATE INDEX IF NOT EXISTS conversation_state ON conversation_posts(state);
      CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS organization (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS cleared_task_history (task_id TEXT PRIMARY KEY, cleared_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS task_migration_backup (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      PRAGMA user_version=3;`);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of this.db.prepare("SELECT id,data FROM tasks").all() as {
        id: string;
        data: string;
      }[]) {
        const old = JSON.parse(row.data);
        if (old.schemaVersion === 3) continue;
        this.db
          .prepare("INSERT OR IGNORE INTO task_migration_backup VALUES (?,?)")
          .run(row.id, row.data);
        const task = {
          ...old,
          schemaVersion: 3,
          agentId: canonicalDev(old.agentId),
          legacyAgentId:
            old.legacyAgentId ||
            (old.agentId && !old.agentId.startsWith("dev_")
              ? old.agentId
              : undefined),
          projectAgentId:
            old.projectAgentId ||
            (old.agentId?.startsWith("room_") ? old.agentId : undefined),
          dependencies: old.dependencies || [],
          priority: old.priority ?? 50,
          validateAfter: old.validateAfter ?? false,
          executionTool:
            old.provider === "cloud"
              ? "codex"
              : old.executionTool || "opencode",
        };
        this.db
          .prepare("UPDATE tasks SET data=? WHERE id=?")
          .run(JSON.stringify(task), row.id);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  tasks(): Task[] {
    return (
      this.db.prepare("SELECT data FROM tasks ORDER BY rowid DESC").all() as {
        data: string;
      }[]
    ).map((r) => JSON.parse(r.data));
  }
  transaction<T>(write: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  clearedTaskIds(): string[] {
    return (
      this.db.prepare("SELECT task_id FROM cleared_task_history").all() as {
        task_id: string;
      }[]
    ).map((r) => r.task_id);
  }
  clearHistory(ids: string[]): string[] {
    const allowed = new Set(ids),
      cleared: string[] = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insert = this.db.prepare(
        "INSERT OR IGNORE INTO cleared_task_history VALUES (?,?)",
      );
      for (const task of this.tasks()) {
        if (!allowed.has(task.id) || !terminal.has(task.state)) continue;
        if (insert.run(task.id, new Date().toISOString()).changes)
          cleared.push(task.id);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    this.event(
      null,
      "history.cleared",
      `Cleared ${cleared.length} finished tasks from history. Records, logs and usage retained.`,
    );
    return cleared;
  }
  restoreHistory(ids: string[]): string[] {
    const restore = this.db.prepare(
        "DELETE FROM cleared_task_history WHERE task_id=?",
      ),
      restored: string[] = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const id of new Set(ids))
        if (restore.run(id).changes) restored.push(id);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    this.event(
      null,
      "history.restored",
      `Restored ${restored.length} finished tasks to history.`,
    );
    return restored;
  }
  task(id: string): Task {
    const row = this.db.prepare("SELECT data FROM tasks WHERE id=?").get(id) as
      { data: string } | undefined;
    if (!row) throw Object.assign(new Error("Task not found"), { status: 404 });
    return JSON.parse(row.data);
  }
  create(
    input: Pick<TaskInput, "projectId" | "title" | "prompt" | "provider"> &
      Partial<TaskInput>,
    model: string,
    initialState: TaskState = "queued",
  ): Task {
    const now = new Date().toISOString();
    const task: Task = {
      ...input,
      checkpoint: input.checkpoint ?? false,
      risk: input.risk ?? "low",
      agentId: input.agentInstanceId
        ? input.agentId
        : canonicalDev(input.agentId),
      projectAgentId:
        input.projectAgentId ||
        (input.agentId?.startsWith("room_") ? input.agentId : undefined),
      dependencies: input.dependencies || [],
      priority: input.priority ?? 50,
      validateAfter: input.validateAfter ?? false,
      executionTool:
        input.provider === "cloud"
          ? input.executionTool === "opencode"
            ? "opencode"
            : "codex"
          : input.executionTool || "opencode",
      schemaVersion: 3,
      id: randomUUID(),
      model,
      state: initialState,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      exitCode: null,
      sessionId: null,
      pid: null,
      error: null,
      changes: [],
      changeError: null,
    } as Task;
    this.db
      .prepare("INSERT INTO tasks VALUES (?,?)")
      .run(task.id, JSON.stringify(task));
    this.event(task.id, "task.created", `${initialState}: ${task.title}`);
    return task;
  }
  patch(
    id: string,
    patch: Partial<
      Pick<
        Task,
        | "sessionId"
        | "pid"
        | "exitCode"
        | "error"
        | "changes"
        | "changeError"
        | "routing"
        | "checkpointRef"
        | "approvedAt"
        | "retryCount"
        | "parentTaskId"
        | "handoff"
        | "planId"
        | "validation"
        | "diffs"
        | "reviewState"
        | "reviewedAt"
        | "approvalType"
        | "approvalDecision"
        | "preRunGit"
        | "dependencies"
        | "legacyAgentId"
        | "assignment"
        | "requestedDepartmentId"
        | "queueReason"
        | "usage"
        | "model"
        | "executionTool"
        | "checkpoint"
        | "intake"
        | "epic"
        | "epicId"
        | "epicStage"
        | "result"
        | "provider"
        | "agentId"
        | "agentInstanceId"
        | "prompt"
        | "risk"
      >
    >,
  ) {
    const task = {
      ...this.task(id),
      ...patch,
      ...(patch.error ? { error: redactSecrets(patch.error) } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare("UPDATE tasks SET data=? WHERE id=?")
      .run(JSON.stringify(task), id);
    return task;
  }
  transition(id: string, state: TaskState, message?: string) {
    const task = this.task(id);
    const closingEpic =
      task.state === "draft" &&
      state === "completed" &&
      task.epic?.phase === "closed" &&
      task.reviewState === "accepted";
    if (!closingEpic && !canTransition(task.state, state))
      throw Object.assign(
        new Error(`Cannot transition ${task.state} to ${state}`),
        { status: 409 },
      );
    task.state = state;
    task.updatedAt = new Date().toISOString();
    if ((state === "running" || state === "connecting") && !task.startedAt)
      task.startedAt = task.updatedAt;
    if (terminal.has(state)) task.finishedAt = task.updatedAt;
    this.db
      .prepare("UPDATE tasks SET data=? WHERE id=?")
      .run(JSON.stringify(task), id);
    this.event(id, `task.${state}`, message || `${task.title}: ${state}`);
    return task;
  }
  event(taskId: string | null, kind: string, message: string): StudioEvent {
    message = redactSecrets(message);
    // Credentials are not accepted by our API or passed to workers. Bound output size per event.
    const createdAt = new Date().toISOString();
    const result = this.db
      .prepare(
        "INSERT INTO events(task_id,kind,message,created_at) VALUES (?,?,?,?)",
      )
      .run(taskId, kind, message.slice(0, 16000), createdAt);
    const event = {
      id: Number(result.lastInsertRowid),
      taskId,
      kind,
      message: message.slice(0, 16000),
      createdAt,
    };
    this.onEvent?.(event);
    return event;
  }
  events(after = 0, taskId?: string, limit = 500): StudioEvent[] {
    const rows = taskId
      ? this.db
          .prepare(
            "SELECT * FROM events WHERE id>? AND task_id=? ORDER BY id DESC LIMIT ?",
          )
          .all(after, taskId, limit)
      : this.db
          .prepare("SELECT * FROM events WHERE id>? ORDER BY id DESC LIMIT ?")
          .all(after, limit);
    return (
      rows as {
        id: number;
        task_id: string | null;
        kind: string;
        message: string;
        created_at: string;
      }[]
    )
      .reverse()
      .map((r) => ({
        id: r.id,
        taskId: r.task_id,
        kind: r.kind,
        message: r.message,
        createdAt: r.created_at,
      }));
  }
  messages(): ChatMessage[] {
    return (
      this.db.prepare("SELECT data FROM messages ORDER BY rowid").all() as {
        data: string;
      }[]
    ).map((r) => JSON.parse(r.data));
  }
  saveMessage(message: ChatMessage) {
    this.db
      .prepare(
        "INSERT INTO messages VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(message.id, JSON.stringify(message));
  }
  conversationPosts(
    departmentId: string,
    projectId: string,
    epicId = "",
    limit = 100,
  ) {
    return (
      this.db
        .prepare(
          "SELECT data FROM conversation_posts WHERE department_id=? AND project_id=? AND epic_id=? ORDER BY rowid DESC LIMIT ?",
        )
        .all(departmentId, projectId, epicId, limit) as { data: string }[]
    )
      .reverse()
      .map((row) => JSON.parse(row.data) as ConversationPost);
  }
  epicChatEvents(ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .prepare(
        `SELECT events.id, task_id AS taskId, message, created_at AS createdAt
       FROM json_each(?) JOIN events ON task_id = json_each.value
       WHERE kind IN ('epic.ready', 'epic.blocked')
       ORDER BY events.id DESC LIMIT 150`,
      )
      .all(JSON.stringify(ids)) as {
      id: number;
      taskId: string;
      message: string;
      createdAt: string;
    }[];
  }
  conversationPost(id: string): ConversationPost | undefined {
    const row = this.db
      .prepare("SELECT data FROM conversation_posts WHERE id=?")
      .get(id) as { data: string } | undefined;
    return row && JSON.parse(row.data);
  }
  pendingConversationPosts(state: "queued" | "responding", limit: number) {
    return (
      this.db
        .prepare(
          "SELECT data FROM conversation_posts WHERE state=? ORDER BY rowid LIMIT ?",
        )
        .all(state, limit) as { data: string }[]
    ).map((row) => JSON.parse(row.data) as ConversationPost);
  }
  saveConversationPost(post: ConversationPost) {
    this.db
      .prepare(
        "INSERT INTO conversation_posts VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, data=excluded.data",
      )
      .run(
        post.id,
        post.departmentId,
        post.projectId,
        post.epicId || "",
        post.state,
        JSON.stringify(post),
      );
  }
  setting<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare("SELECT data FROM settings WHERE key=?")
      .get(key) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : fallback;
  }
  records<T>(kind: string): T[] {
    return (
      this.db
        .prepare("SELECT data FROM organization WHERE kind=? ORDER BY rowid")
        .all(kind) as { data: string }[]
    ).map((r) => JSON.parse(r.data));
  }
  saveRecord<T extends { id: string }>(kind: string, record: T) {
    this.db
      .prepare(
        "INSERT INTO organization VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data",
      )
      .run(kind, record.id, JSON.stringify(record));
  }
  saveSetting(key: string, value: unknown) {
    this.db
      .prepare(
        "INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
      )
      .run(key, JSON.stringify(value));
  }
  plans(): StudioPlan[] {
    return (
      this.db.prepare("SELECT data FROM plans ORDER BY rowid DESC").all() as {
        data: string;
      }[]
    ).map((r) => JSON.parse(r.data));
  }
  plan(id: string): StudioPlan {
    const plan = this.plans().find((p) => p.id === id);
    if (!plan)
      throw Object.assign(new Error("Plan not found"), { status: 404 });
    return plan;
  }
  savePlan(plan: StudioPlan) {
    this.db
      .prepare(
        "INSERT INTO plans VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(plan.id, JSON.stringify(plan));
  }
  saveProposal(
    proposal: import("../../../packages/shared/src/types.js").RoutingDecision,
  ) {
    this.db
      .prepare("INSERT INTO proposals VALUES (?,?)")
      .run(proposal.id, JSON.stringify(proposal));
  }
  proposal(
    id: string,
  ): import("../../../packages/shared/src/types.js").RoutingDecision {
    const row = this.db
      .prepare("SELECT data FROM proposals WHERE id=?")
      .get(id) as { data: string } | undefined;
    if (!row)
      throw Object.assign(new Error("Routing proposal not found"), {
        status: 404,
      });
    return JSON.parse(row.data);
  }
  recover() {
    for (const task of this.tasks()) {
      if (["connecting", "running", "validating"].includes(task.state)) {
        if (task.startedAt)
          this.patch(task.id, {
            changeError:
              "File comparison unavailable after restart. Review the workspace for partial edits.",
          });
        this.transition(
          task.id,
          "interrupted",
          "Server restarted. Run interrupted; retry explicitly.",
        );
      }
    }
    for (const message of this.messages())
      if (message.state === "streaming")
        this.saveMessage({ ...message, state: "interrupted" });
  }
  close() {
    this.db.close();
  }
}
