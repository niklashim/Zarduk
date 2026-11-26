import type { Express } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { department, fail } from "./organization.js";
import { riskyOperation } from "./router.js";
import { schedulerPolicy } from "./scheduler.js";
import type { Store } from "./store.js";
import type { StudioEpics } from "./studio-epics.js";
import type { StudioIntake } from "./studio-intake.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import type { Department } from "../../../packages/shared/src/organization.js";
import type { Task } from "../../../packages/shared/src/types.js";

/**
 * "safe" approves only local, read-only runs (nothing leaves the machine and
 * no files change); "all" also approves cloud runs, workspace edits and
 * manager routing. Scopes saved before levels existed mean "all".
 */
type Level = "safe" | "all";
type Scope = { departmentId: string; projectId: string; level?: Level };
const key = "studio:auto-approval";
const retryMessage = "Auto-approval waiting: ";
const inputSchema = z
  .object({
    departmentId: z.string().min(1).max(100),
    projectId: z.string().min(1).max(80),
    enabled: z.boolean(),
    level: z.enum(["safe", "all"]).optional(),
  })
  .strict();
const sameScope = (a: Scope, b: { departmentId?: string; projectId: string }) =>
  a.departmentId === b.departmentId && a.projectId === b.projectId;

export function autoApprovalApi(
  app: Express,
  store: Store,
  intake: StudioIntake,
  epics: StudioEpics,
  approveExecution: (
    id: string,
    raw: unknown,
    check: () => void,
  ) => Promise<Task>,
) {
  const scopes = () => store.setting<Scope[]>(key, []);
  let stopped = false;
  let approving = false;
  const retryAt = new Map<string, number>();

  function eligible(task: Task, level: Level = "all") {
    if (task.state !== "awaiting_approval") return false;
    if (level === "safe")
      return (
        task.approvalType === "review" &&
        task.provider === "local" &&
        task.assignment?.readOnly === true &&
        task.risk !== "high" &&
        !riskyOperation(task.prompt) &&
        (Boolean(task.intake?.plan) ||
          (task.intake?.workflow === "single" &&
            task.intake.phase === "awaiting_review"))
      );
    if (task.approvalType === "manager")
      return (
        Boolean(task.epic || task.intake) &&
        config.executionBackend === "opencode-v2" &&
        store.setting("codex:enabled", false) &&
        schedulerPolicy(store).cloudTaskLimit >= 1
      );
    if (!task.assignment || task.risk === "high" || riskyOperation(task.prompt))
      return false;
    if (task.approvalType === "review")
      return (
        task.provider === "local" &&
        (Boolean(task.intake?.plan) ||
          (task.intake?.workflow === "single" &&
            task.intake.phase === "awaiting_review"))
      );
    return (
      task.approvalType === "cloud" &&
      task.provider === "cloud" &&
      store.setting("codex:enabled", false) &&
      schedulerPolicy(store).cloudTaskLimit >= 1 &&
      (config.executionBackend === "opencode-v2" || task.assignment.readOnly)
    );
  }

  function allowed(task: Task, enabled: Scope[], rooms: Department[]) {
    const scope = enabled.find((value) => sameScope(value, task));
    return (
      !!scope &&
      rooms.some(
        (room) =>
          !room.disabled &&
          room.id === task.departmentId &&
          room.projectId === task.projectId,
      ) &&
      config.projects.some((project) => project.id === task.projectId) &&
      eligible(task, scope.level ?? "all")
    );
  }

  function clearRetry(task: Task) {
    retryAt.delete(task.id);
    if (task.queueReason?.startsWith(retryMessage))
      store.patch(task.id, { queueReason: null });
  }

  async function pump() {
    if (stopped || approving || !store.db.isOpen) return;
    const enabled = scopes();
    if (!enabled.length) return;
    const pending = store.tasksInStates("awaiting_approval");
    if (!pending.length) return;
    const rooms = store.records<Department>("department");
    const task = pending.find(
      (item) =>
        (retryAt.get(item.id) || 0) <= Date.now() &&
        allowed(item, enabled, rooms),
    );
    if (!task) return;

    const check = () => {
      if (stopped || !store.db.isOpen) fail("Auto-approval stopped", 409);
      const current = store.task(task.id);
      if (
        current.approvalType !== task.approvalType ||
        !allowed(current, scopes(), store.records<Department>("department"))
      )
        fail("This auto-approval is no longer pending", 409);
    };
    approving = true;
    try {
      if (task.approvalType === "manager")
        await (task.epic ? epics : intake).approveManager(
          task.id,
          undefined,
          check,
        );
      else if (task.approvalType === "review")
        intake.approve(
          task.id,
          { approvePlan: true, checkpoint: !task.assignment?.readOnly },
          check,
        );
      else
        await approveExecution(
          task.id,
          {
            approveCloudExecution: true,
            checkpoint: !task.assignment?.readOnly,
          },
          check,
        );
      if (!stopped && store.db.isOpen) clearRetry(store.task(task.id));
    } catch (error) {
      if (stopped || !store.db.isOpen) return;
      const current = store.task(task.id);
      if (!allowed(current, scopes(), store.records<Department>("department")))
        return;
      retryAt.set(task.id, Date.now() + 10000);
      const reason =
        retryMessage + redactSecrets((error as Error).message).slice(0, 1000);
      if (current.queueReason !== reason) {
        store.patch(task.id, { queueReason: reason });
        store.event(task.id, "approval.waiting", reason);
      }
    } finally {
      approving = false;
    }
  }

  app.post("/api/studio/auto-approval", (req, res) => {
    const { enabled, level, ...where } = inputSchema.parse(req.body);
    const scope: Scope = { ...where, level: level ?? "safe" };
    if (
      department(store, scope.departmentId).projectId !== scope.projectId ||
      !config.projects.some((project) => project.id === scope.projectId)
    )
      fail(
        "Select the room’s current workspace before changing auto-approval",
        409,
      );
    const previous = scopes();
    const current = previous.find((value) => sameScope(value, scope));
    if (
      (!enabled && !current) ||
      (enabled && current && (current.level ?? "all") === scope.level)
    ) {
      res.json({ autoApprovalScopes: previous });
      return;
    }
    const others = previous.filter((value) => !sameScope(value, scope));
    const updated = enabled ? [...others, scope] : others;
    store.transaction(() => {
      store.saveSetting(key, updated);
      if (!enabled)
        for (const task of store
          .tasks()
          .filter((item) => sameScope(scope, item)))
          clearRetry(task);
      store.event(
        null,
        "approval.policy",
        `Owner turned auto-approval ${enabled ? `on (${scope.level === "safe" ? "local read-only runs only" : "all routine work"})` : "off"} for room ${scope.departmentId} and workspace ${scope.projectId}.`,
      );
    });
    res.json({ autoApprovalScopes: updated });
  });
  const timer = setInterval(() => void pump(), 500);
  timer.unref();
  return {
    scopes,
    close: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
