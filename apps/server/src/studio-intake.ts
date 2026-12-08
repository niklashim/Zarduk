import {
  isCoordinator,
  storedRoleFor,
} from "../../../packages/shared/src/devs.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { config } from "./config.js";
import { inference } from "./inference.js";
import { ollamaManager } from "./manager-generation.js";
import { parseModelJson, tidyPlan } from "./model-answers.js";
import {
  assignment,
  agentInstance,
  department,
  fail,
  organization,
  skillCompatibility,
} from "./organization.js";
import { requireModel } from "./models.js";
import { policyRoute, riskyOperation } from "./router.js";
import { gateway } from "./opencode-v2.js";
import { selectSubscriptionModel } from "./opencode-session.js";
import { schedulerPolicy } from "./scheduler.js";
import {
  reviewedTaskPrompt,
  reviewedTaskMaxChars,
  specialistProfileGuidance,
  specialistPlanMaxChars,
} from "./specialist-context.js";
import { containsSecrets } from "../../../packages/shared/src/secrets.js";
import type {
  Task,
  ExecutionMode,
  RoutingDecision,
} from "../../../packages/shared/src/types.js";
import type { AgentInstance } from "../../../packages/shared/src/organization.js";
import type { Store } from "./store.js";
import type { TaskManager } from "./tasks.js";

export const studioRequestInput = z
  .object({
    requestId: z.string().uuid(),
    projectId: z.string(),
    departmentId: z.string(),
    prompt: z.string().trim().min(1).max(8000),
    executionMode: z.enum(["auto", "local", "codex"]).default("auto"),
  })
  .strict();

export function specialistProvider(
  target: AgentInstance,
  executionMode: ExecutionMode,
  prompt: string,
) {
  if (executionMode === "local") {
    if (target.executionTool === "codex")
      fail(
        "This agent requires Codex. Change execution mode or choose a local agent.",
        409,
      );
    return "local";
  }
  return executionMode === "codex" ||
    target.preferredProvider === "cloud" ||
    policyRoute(prompt)
    ? "cloud"
    : "local";
}

const intakeInput = studioRequestInput.extend({
  workflow: z.literal("single").optional(),
  specialistId: z.string().min(1).max(100).optional(),
});
type StudioRequestInput = z.infer<typeof intakeInput>;
type SavedRouting = {
  recoveredProposalId?: string;
  routing?: RoutingDecision;
};
export const requestFingerprint = (input: StudioRequestInput) =>
  createHash("sha256").update(JSON.stringify(input)).digest("hex");

export function roomManager(store: Store, roomId: string) {
  const org = organization(store);
  return org.instances.find(
    (a) =>
      a.departmentId === roomId &&
      a.enabled &&
      !a.removedAt &&
      isCoordinator(org.templates.find((t) => t.id === a.templateId)),
  );
}

export function requireCodexRouting(store: Store) {
  if (
    config.executionBackend !== "opencode-v2" ||
    !store.setting("codex:enabled", false) ||
    schedulerPolicy(store).cloudTaskLimit < 1
  )
    fail(
      "Enable Codex in Connectors and allow cloud tasks before approving manager routing",
      409,
    );
}

export async function checkedManagerModel(store: Store, raw: unknown) {
  const { model } = z
    .object({
      model: z.string().min(1).max(160),
      approveManagerCodex: z.literal(true),
    })
    .strict()
    .parse(raw);
  if ((await connectedManagerModel(store)) !== model)
    fail(
      "The Codex default changed. Refresh and review the current model before approving",
      409,
    );
  return model;
}

export async function connectedManagerModel(store: Store) {
  requireCodexRouting(store);
  const available = await gateway("/connections");
  if (!available.connected)
    fail("Connect your ChatGPT subscription in OpenCode first", 409);
  requireCodexRouting(store);
  return `openai/${selectSubscriptionModel(available.models).id}`;
}
const maxPlanItems = 64;
const planSchema = z
  .object({
    summary: z.string().min(1),
    steps: z.array(z.string().min(1)).min(1).max(maxPlanItems),
    validation: z.array(z.string().min(1)).min(1).max(maxPlanItems),
  })
  .strict()
  .refine(
    (plan) =>
      [plan.summary, ...plan.steps, ...plan.validation].reduce(
        (sum, item) => sum + item.length,
        0,
      ) <= specialistPlanMaxChars,
    "The specialist plan exceeds 64,000 characters. Split the work into smaller plans.",
  );
const planFormat = {
  type: "object",
  properties: {
    summary: { type: "string" },
    steps: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: maxPlanItems,
    },
    validation: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: maxPlanItems,
    },
  },
  required: ["summary", "steps", "validation"],
  additionalProperties: false,
};
type Preparation = {
  plan: unknown;
  model: string;
  usage?: { inputTokens?: number; outputTokens?: number };
};

export class StudioIntake {
  private active?: { id: string; controller: AbortController };
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  // Per-task back-off for requests waiting on a model, so one waiting request
  // never blocks later requests in other rooms (head-of-line blocking).
  private waitingUntil = new Map<string, number>();
  constructor(
    private store: Store,
    private manager: Pick<TaskManager, "pump">,
    private route: (
      input: unknown,
      signal?: AbortSignal,
      approvedManagerModel?: string,
    ) => Promise<RoutingDecision>,
    private prepare?: (task: Task, signal: AbortSignal) => Promise<Preparation>,
  ) {
    for (const t of store.tasks())
      if (
        t.state === "draft" &&
        t.intake &&
        ["routing", "preparing"].includes(t.intake.phase)
      ) {
        store.patch(t.id, {
          intake: { ...t.intake, phase: "failed" },
          error:
            "Backend restarted during preparation. No execution started. Retry preparation explicitly.",
        });
        store.transition(
          t.id,
          "failed",
          "Preparation interrupted by backend restart; no replay.",
        );
      }
    this.timer = setInterval(() => this.pump(), 500);
    this.timer.unref();
  }
  submit(raw: unknown, saved?: SavedRouting) {
    const input = intakeInput.parse(raw);
    const fingerprint = requestFingerprint(input);
    const existing = this.store
      .tasks()
      .find((t) => t.intake?.requestId === input.requestId);
    if (existing) {
      if (existing.intake!.fingerprint !== fingerprint)
        fail("Request ID already used with other instructions", 409);
      return existing;
    }
    const room = department(this.store, input.departmentId);
    if (
      room.projectId !== input.projectId ||
      !config.projects.some((p) => p.id === input.projectId)
    )
      fail("Choose the studio's current authorized workspace", 409);
    if (containsSecrets(input.prompt))
      fail("Secret material is not accepted in prompts");
    if (
      this.store.tasks().filter((t) => t.state === "draft" && t.intake)
        .length >= 100
    )
      fail("Studio preparation queue is full", 409);
    if (input.specialistId) {
      const { instance, template } = agentInstance(
        this.store,
        input.specialistId,
      );
      if (
        instance.departmentId !== room.id ||
        !instance.permissions.projectIds.includes(input.projectId) ||
        isCoordinator(template)
      )
        fail("Choose an eligible specialist in this room and workspace", 409);
      const issues = skillCompatibility(this.store, instance);
      if (issues.length) fail(issues.join("; "), 409);
      const provider = specialistProvider(
        instance,
        input.executionMode,
        input.prompt,
      );
      saved = {
        routing: {
          id: randomUUID(),
          projectId: input.projectId,
          departmentId: room.id,
          targetProjectId: input.projectId,
          targetDepartmentId: room.id,
          agentId: instance.id,
          agentInstanceId: instance.id,
          prompt: input.prompt,
          provider,
          modelProvider: provider,
          model: "Quick task",
          executionMode: input.executionMode,
          reason: `Owner tagged ${instance.name} in Quick task.`,
          policyOverride: false,
          elapsedMs: 0,
          createdAt: new Date().toISOString(),
        },
      };
    }
    const pm = input.specialistId
      ? undefined
      : roomManager(this.store, room.id);
    const managerApproval =
      ((config.executionBackend === "opencode-v2" &&
        input.executionMode === "codex") ||
        (input.executionMode === "auto" && pm?.managerCodex)) &&
      !input.specialistId &&
      !saved?.routing &&
      !saved?.recoveredProposalId;
    this.store.db.exec("BEGIN IMMEDIATE");
    try {
      const task = this.saveDraft(
        input,
        input.prompt.split("\n")[0].slice(0, 140),
        pm?.id,
        saved,
      );
      this.store.event(
        task.id,
        "request.submitted",
        input.specialistId
          ? `Instruction saved for the tagged specialist. ${input.workflow === "single" ? "Review the scope before execution." : "A local plan will be prepared for approval."}`
          : input.workflow === "single"
            ? "Instruction saved for one specialist. Review the assigned scope before execution."
            : "Instruction saved. Project Manager routing and local specialist preparation are queued; execution requires approval.",
      );
      const created = managerApproval
        ? this.awaitManagerApproval(task.id)
        : this.store.task(task.id);
      this.store.db.exec("COMMIT");
      return created;
    } catch (e) {
      this.store.db.exec("ROLLBACK");
      throw e;
    }
  }
  private awaitManagerApproval(id: string) {
    this.store.patch(id, { approvalType: "manager" });
    return this.store.transition(
      id,
      "awaiting_approval",
      "Approve Codex routing for the Project Manager before the request and room profiles are sent.",
    );
  }
  private saveDraft(
    input: StudioRequestInput,
    title: string,
    managerId?: string,
    saved?: SavedRouting,
  ) {
    const task = this.store.create(
      {
        projectId: input.projectId,
        departmentId: input.departmentId,
        prompt: input.prompt,
        executionMode: input.executionMode,
        title,
        provider:
          saved?.routing?.provider ??
          (input.executionMode === "local" ? "local" : "cloud"),
        agentInstanceId: input.specialistId || managerId,
        agentId: managerId ? storedRoleFor.coordinator : undefined,
        checkpoint: true,
        risk: riskyOperation(input.prompt) ? "high" : "low",
      },
      "Pending assignment",
      "draft",
    );
    return this.store.patch(task.id, {
      intake: {
        requestId: input.requestId,
        fingerprint: requestFingerprint(input),
        originalPrompt: input.prompt,
        workflow: input.workflow,
        specialistId: input.specialistId,
        phase: "queued",
        recoveredProposalId: saved?.recoveredProposalId,
      },
      routing: saved?.routing,
      requestedDepartmentId: input.departmentId,
    });
  }
  queueEpicTask(
    epic: Task,
    title: string,
    stage: number,
    routing: RoutingDecision,
  ) {
    // The Project Manager already wrote a concrete brief for this stage, so
    // skip the separate local planning call: review the brief, then execute.
    const task = this.queueAssignedTask(
      title,
      {
        ...routing,
        targetProjectId: epic.projectId,
        targetDepartmentId: epic.departmentId!,
        executionMode: routing.executionMode || epic.executionMode,
      },
      "single",
    );
    return this.store.patch(task.id, { epicId: epic.id, epicStage: stage });
  }
  queueAssignedTask(
    title: string,
    routing: RoutingDecision & {
      targetProjectId: string;
      targetDepartmentId: string;
    },
    workflow?: "single",
  ) {
    return this.saveDraft(
      {
        requestId: randomUUID(),
        projectId: routing.targetProjectId,
        departmentId: routing.targetDepartmentId,
        executionMode: routing.executionMode || "auto",
        prompt: routing.prompt,
        workflow,
      },
      title,
      undefined,
      { routing },
    );
  }
  recoverProposal(id: string) {
    const p = this.store.proposal(id);
    if (
      !p.departmentId ||
      !p.targetDepartmentId ||
      p.departmentId !== p.targetDepartmentId
    )
      fail("Only same-studio proposals can be recovered", 409);
    if (this.store.tasks().some((t) => t.routing?.id === id))
      return this.store.tasks().find((t) => t.routing?.id === id)!;
    return this.submit(
      {
        requestId: id,
        projectId: p.targetProjectId || p.projectId,
        departmentId: p.departmentId,
        prompt: p.prompt,
        executionMode: p.executionMode || "auto",
      },
      { recoveredProposalId: id },
    );
  }
  retry(id: string) {
    const t = this.store.task(id);
    if (!t.intake || !["failed", "cancelled", "interrupted"].includes(t.state))
      fail("No failed preparation to retry", 409);
    const existing = this.store.tasks().find((a) => a.parentTaskId === id);
    if (existing) return existing;
    if ((t.retryCount || 0) >= 2)
      fail("Preparation retry limit reached (2)", 409);
    const next = this.submit(
      {
        requestId: randomUUID(),
        projectId: t.projectId,
        departmentId: t.departmentId,
        prompt: t.intake.originalPrompt,
        workflow: t.intake.workflow,
        specialistId: t.intake.specialistId,
        executionMode: t.executionMode || "auto",
      },
      { routing: !t.startedAt && t.assignment ? t.routing : undefined },
    );
    return this.store.patch(next.id, {
      parentTaskId: id,
      retryCount: (t.retryCount || 0) + 1,
    });
  }
  async approveManager(
    id: string,
    raw: unknown,
    checkAutoApproval?: () => void,
  ) {
    const pending = () => {
      const t = this.store.task(id);
      if (
        t.state !== "awaiting_approval" ||
        t.approvalType !== "manager" ||
        !t.intake
      )
        fail("No Codex routing approval is pending", 409);
      return t as Task & { intake: NonNullable<Task["intake"]> };
    };
    pending();
    const model = checkAutoApproval
      ? await connectedManagerModel(this.store)
      : await checkedManagerModel(this.store, raw);
    checkAutoApproval?.();
    const task = pending();
    this.store.db.exec("BEGIN IMMEDIATE");
    try {
      this.store.patch(id, {
        approvalType: undefined,
        intake: {
          ...task.intake,
          managerApproval: { model, approvedAt: new Date().toISOString() },
        },
      });
      const next = this.store.transition(
        id,
        "draft",
        checkAutoApproval
          ? `Room auto-approval authorized manager routing with ${model}.`
          : `Owner approved manager routing with ${model}. Specialist execution still requires approval.`,
      );
      this.store.db.exec("COMMIT");
      return next;
    } catch (e) {
      this.store.db.exec("ROLLBACK");
      throw e;
    }
  }
  cancel(id: string) {
    const t = this.store.task(id);
    if (!t.intake || t.state !== "draft") return undefined;
    if (this.active?.id === id)
      this.active.controller.abort(new Error("Preparation cancelled"));
    return this.store.transition(
      id,
      "cancelled",
      "Owner cancelled preparation. No execution started.",
    );
  }
  approve(id: string, raw: unknown, checkAutoApproval?: () => void) {
    const input = z
      .object({
        approvePlan: z.literal(true),
        checkpoint: z.boolean().default(false),
      })
      .strict()
      .parse(raw);
    const t = this.store.task(id);
    if (
      t.state !== "awaiting_approval" ||
      t.provider !== "local" ||
      t.approvalType !== "review" ||
      (!t.intake?.plan &&
        !(
          t.intake?.workflow === "single" &&
          t.assignment &&
          t.intake.phase === "awaiting_review"
        ))
    )
      fail("No prepared local plan is awaiting approval", 409);
    if (!t.assignment?.readOnly && !input.checkpoint)
      fail("Explicit checkpoint consent is required for workspace edits", 409);
    checkAutoApproval?.();
    this.store.patch(id, {
      approvedAt: new Date().toISOString(),
      approvalDecision: "approved_risk",
      checkpoint: !t.assignment?.readOnly ? input.checkpoint : false,
    });
    const result = this.store.transition(
      id,
      "queued",
      checkAutoApproval
        ? "Room auto-approval authorized the assigned scope and local execution."
        : "Owner approved the assigned scope and local execution.",
    );
    this.manager.pump();
    return result;
  }
  pump() {
    if (!this.store.db.isOpen) {
      this.close();
      return;
    }
    if (this.stopped || this.active) return;
    const now = Date.now();
    for (const [id, until] of this.waitingUntil)
      if (until <= now) this.waitingUntil.delete(id);
    // While a model is busy, still assign requests whose specialist is already
    // known (tagged or saved routing): that step needs no inference, and it
    // lets the owner review and pre-approve the next task during a long run.
    const task = this.store.nextIntake([...this.waitingUntil.keys()], {
      routedOnly: inference.localBusy,
    });
    if (!task) return;
    const controller = new AbortController();
    this.active = { id: task.id, controller };
    void this.process(task.id, controller.signal)
      .catch((e) => {
        if (this.stopped || !this.store.db.isOpen) return;
        const t = this.store.task(task.id);
        if ((e as any).code === "INFERENCE_BUSY" && t.state === "draft") {
          this.store.patch(t.id, {
            intake: {
              ...t.intake!,
              phase:
                t.intake!.phase === "preparing"
                  ? "queued_preparation"
                  : "queued",
            },
          });
          return;
        }
        if (!this.stopped && t.state === "draft") {
          this.store.patch(t.id, {
            intake: { ...t.intake!, phase: "failed" },
            error: (e as Error).message,
          });
          this.store.transition(
            t.id,
            "failed",
            "Preparation failed; no execution started. " + (e as Error).message,
          );
        }
      })
      .finally(() => {
        this.active = undefined;
      });
  }
  private async process(id: string, signal: AbortSignal) {
    let task = this.store.task(id);
    if (task.intake!.phase === "queued") {
      this.store.patch(id, { intake: { ...task.intake!, phase: "routing" } });
      const previous =
        task.routing ||
        (task.intake!.recoveredProposalId
          ? this.store.proposal(task.intake!.recoveredProposalId)
          : undefined);
      this.store.event(
        id,
        "request.routing",
        previous
          ? task.intake!.specialistId
            ? "Using the specialist tagged by the owner."
            : "Using the saved Project Manager assignment."
          : "Project Manager is reviewing the room's saved agent profiles.",
      );
      const approvedManagerModel = task.intake!.managerApproval?.model;
      if (approvedManagerModel && !previous) requireCodexRouting(this.store);
      const decision =
        previous ??
        (await this.route(
          {
            projectId: task.projectId,
            departmentId: task.departmentId,
            prompt: task.intake!.originalPrompt,
            executionMode: task.executionMode || "auto",
          },
          signal,
          approvedManagerModel,
        ));
      if (signal.aborted || this.store.task(id).state !== "draft") return;
      if (
        decision.targetDepartmentId !== task.departmentId ||
        decision.targetProjectId !== task.projectId
      )
        fail(
          "Delegation changed workspace; submit a reviewed request in the target studio",
          409,
        );
      const snapshot = await assignment(
        this.store,
        decision.agentId,
        task.projectId,
      );
      if (snapshot.departmentId !== task.departmentId)
        fail("The assigned specialist is no longer in this studio", 409);
      if (isCoordinator(snapshot))
        fail("The Project Manager must delegate to a specialist", 409);
      const a = agentInstance(this.store, snapshot.instanceId).instance;
      const model = a.preferredModel || config.opencodeModel;
      if (decision.provider === "local") await requireModel(model);
      if (signal.aborted || this.store.task(id).state !== "draft") return;
      const single = task.intake!.workflow === "single";
      this.store.transaction(() => {
        this.store.patch(id, {
          provider: decision.provider,
          ...(single && {
            prompt: `${task.intake!.originalPrompt}\n\nVerify the requested outcome in this run. Report the checks performed and anything you could not verify.`,
          }),
          agentId: snapshot.role,
          agentInstanceId: snapshot.instanceId,
          assignment: snapshot,
          routing: decision,
          model:
            decision.provider === "cloud" ? "Codex · approval required" : model,
          executionTool:
            config.executionBackend === "opencode-v2"
              ? "opencode"
              : a.executionTool,
          approvalType: single
            ? decision.provider === "cloud"
              ? "cloud"
              : "review"
            : undefined,
          intake: {
            ...task.intake!,
            phase: single ? "awaiting_review" : "queued_preparation",
            preparationModel: single
              ? undefined
              : `ollama/${a.preferredModel || config.ollamaModel}`,
          },
        });
        this.store.event(
          id,
          "request.assigned",
          single
            ? `${snapshot.instanceName} assigned to carry out and verify the request.`
            : `${snapshot.instanceName} assigned. A local model will propose steps before any execution.`,
        );
        if (single)
          this.store.transition(
            id,
            "awaiting_approval",
            "Review the original request and specialist permissions before execution.",
          );
      });
      return;
    }
    if (!this.prepare) {
      try {
        await requireModel(
          task.intake!.preparationModel!.replace(/^ollama\//, ""),
        );
      } catch (e) {
        if (signal.aborted || this.store.task(id).state !== "draft") return;
        const reason = `Waiting for local specialist preparation: ${(e as Error).message}`;
        if (this.store.task(id).queueReason !== reason) {
          this.store.patch(id, { queueReason: reason });
          this.store.event(id, "request.waiting", reason);
        }
        this.waitingUntil.set(id, Date.now() + 5000);
        return;
      }
    }
    if (signal.aborted || this.store.task(id).state !== "draft") return;
    this.store.patch(id, {
      intake: { ...task.intake!, phase: "preparing" },
      queueReason: null,
    });
    this.store.event(
      id,
      "request.preparing",
      `${task.assignment!.instanceName} is preparing a plan locally; no execution tools are available.`,
    );
    const release = inference.acquire(
      `local preparation · ${task.departmentId}/${task.agentInstanceId}`,
    );
    let result: Preparation;
    try {
      if (this.prepare) result = await this.prepare(task, signal);
      else {
        const model = task.intake!.preparationModel!.replace(/^ollama\//, "");
        const messages = [
          {
            role: "system" as const,
            content: `You are ${task.assignment!.instanceName}. Zarduk is collecting a plan and will handle approval. Return JSON with summary, steps, and validation. Use the detail the task warrants. For complex work, spell out what to inspect, concrete deliverables, ordered steps, and acceptance checks. If the owner asks for a handoff, include what evidence, decisions, and open questions the specialist should put in the brief for the next agent. A later agent runs as a separate task. Do not execute tools, read files, change permissions, contact others, or claim work is done. File details are unverified. No image/audio generation provider is configured. Plan work the assigned specialist can perform within the original request and authorized workspace ${task.projectId}. Zarduk runs one assigned specialist for this task. Do not add a second approval or a handoff requirement from the profile. ${specialistProfileGuidance}\n\nSAVED SPECIALIST PROFILE:\n${task.assignment!.instructions}`,
          },
          { role: "user" as const, content: task.intake!.originalPrompt },
        ];
        const response = await ollamaManager({
          url: config.ollamaUrl,
          model,
          prompt: "Prepare a reviewable plan only.",
          messages,
          format: planFormat,
          maxOutputTokens: 8192,
          generationTimeoutMs: 480000,
          signal,
          context: config.routerContext,
        });
        try {
          result = {
            plan: parseModelJson(response.text),
            model: `ollama/${model}`,
            usage: response.usage,
          };
        } catch {
          fail("Ollama did not return a valid JSON plan. Retry preparation.");
        }
      }
    } finally {
      release();
    }
    if (signal.aborted || this.store.task(id).state !== "draft") return;
    const checked = planSchema.safeParse(tidyPlan(result.plan));
    if (!checked.success)
      fail(
        `Ollama returned an invalid specialist plan. ${checked.error.issues[0]?.message}`,
      );
    const plan = checked.data;
    if (containsSecrets(JSON.stringify(plan)))
      fail("Preparation contained secret-like material; no execution started");
    const prompt = reviewedTaskPrompt(task.intake!.originalPrompt, plan);
    if (prompt.length > reviewedTaskMaxChars)
      fail(
        "The request and plan exceed the execution input limit. Split the work into smaller plans.",
      );
    this.store.db.exec("BEGIN IMMEDIATE");
    try {
      this.store.patch(id, {
        prompt,
        risk: riskyOperation(prompt) ? "high" : task.risk,
        intake: {
          ...task.intake!,
          phase: "awaiting_review",
          plan,
          preparationModel: result.model,
          preparationUsage: result.usage,
        },
        approvalType: task.provider === "cloud" ? "cloud" : "review",
      });
      this.store.transition(
        id,
        "awaiting_approval",
        "Specialist plan ready. Review and approve before execution.",
      );
      this.store.db.exec("COMMIT");
    } catch (e) {
      this.store.db.exec("ROLLBACK");
      throw e;
    }
  }
  close() {
    this.stopped = true;
    clearInterval(this.timer);
    this.active?.controller.abort(new Error("Backend stopping"));
  }
}
