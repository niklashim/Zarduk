import { isCoordinator } from "../../../packages/shared/src/devs.js";
import { managerProfiles } from "./manager-profiles.js";
import { managerFetch } from "./opencode-v2.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Store } from "./store.js";
import { config } from "./config.js";
import { inference } from "./inference.js";
import { ndjson } from "./ndjson.js";
import { discoverAgents } from "./agents.js";
import { devModel, requireModel } from "./models.js";
import { enforceRoute, riskyOperation } from "./router.js";
import { devIds } from "../../../packages/shared/src/devs.js";
import {
  organization,
  registryDefinitions,
  department,
  agentInstance,
  assignment,
  fail,
  skillCompatibility,
} from "./organization.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import type {
  PlanItem,
  Project,
  StudioPlan,
} from "../../../packages/shared/src/types.js";

export const planItems = z
  .array(
    z
      .object({
        title: z.string().trim().min(1).max(160),
        prompt: z.string().trim().min(1).max(8000),
        agentId: z.string().regex(/^[a-z][a-z0-9_-]{0,99}$/),
        provider: z.enum(["local", "cloud"]),
        dependencies: z.array(z.number().int().min(0).max(5)).max(6),
        priority: z.number().int().min(0).max(100),
        risk: z.enum(["low", "high"]),
        executionTool: z.enum(["opencode", "godot", "ollama", "codex"]),
        reason: z.string().max(1000),
      })
      .strict(),
  )
  .min(1)
  .max(6);
export function validateGraph(items: PlanItem[]) {
  const visiting = new Set<number>(),
    done = new Set<number>();
  function visit(i: number) {
    if (visiting.has(i))
      throw Object.assign(new Error("Dependency cycle detected"), {
        status: 400,
      });
    if (done.has(i)) return;
    visiting.add(i);
    for (const d of items[i].dependencies) {
      if (d === i || d < 0 || d >= items.length)
        throw Object.assign(new Error("Invalid or self dependency"), {
          status: 400,
        });
      visit(d);
    }
    visiting.delete(i);
    done.add(i);
  }
  items.forEach((_, i) => visit(i));
}
export function sanitizeItems(raw: unknown): PlanItem[] {
  const items = planItems.parse(raw).map((item) => {
    if (!config.legacyGodot && item.executionTool === "godot")
      fail("Engine-specific validation is archived and unavailable", 409);
    const provider = enforceRoute(item.provider, item.prompt).provider;
    return {
      ...item,
      provider,
      risk: riskyOperation(item.prompt) ? "high" : item.risk,
      dependencies: [...new Set(item.dependencies)],
      executionTool:
        provider === "cloud"
          ? "codex"
          : item.executionTool === "codex"
            ? "opencode"
            : item.executionTool,
    } as PlanItem;
  });
  validateGraph(items);
  return items;
}
export async function decompose(
  store: Store,
  project: Project,
  request: string,
  departmentId?: string,
): Promise<StudioPlan> {
  const org = organization(store),
    room = departmentId ? department(store, departmentId) : undefined;
  const pm = room
    ? org.instances.find(
        (a) =>
          a.departmentId === room.id &&
          a.enabled &&
          !a.removedAt &&
          isCoordinator(org.templates.find((t) => t.id === a.templateId)),
      )
    : undefined;
  const model =
    pm?.preferredModel ||
    (room ? config.ollamaModel : devModel(store, project.id, "dev_manager"));
  const release = inference.acquire(
    `Project Manager planning · ${room?.id || "game"}/${pm?.id || (room ? "system_manager" : "dev_manager")}`,
  );
  store.event(
    null,
    "manager.planning",
    `Project Manager decomposing a request for ${project.name}`,
  );
  try {
    if (config.executionBackend !== "opencode-v2") await requireModel(model);
    const agents = room
      ? (await registryDefinitions(store, room.id, project.id)).filter(
          (a) =>
            !skillCompatibility(
              store,
              org.instances.find((i) => i.id === a.id)!,
            ).length,
        )
      : await discoverAgents(project);
    let actualModel = model;
    let items: PlanItem[] | undefined,
      correction = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await managerFetch(config.ollamaUrl + "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(config.managerTimeout),
        body: JSON.stringify({
          model,
          stream: true,
          think: false,
          keep_alive: config.ollamaKeepAlive,
          options: {
            num_ctx: config.routerContext,
            num_predict: 1800,
            temperature: 0,
          },
          format: {
            type: "object",
            properties: {
              tasks: {
                type: "array",
                minItems: 1,
                maxItems: 6,
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    prompt: { type: "string" },
                    agentId: { type: "string", enum: agents.map((a) => a.id) },
                    provider: { type: "string", enum: ["local", "cloud"] },
                    dependencies: {
                      type: "array",
                      items: { type: "integer", minimum: 0, maximum: 5 },
                    },
                    priority: { type: "integer", minimum: 0, maximum: 100 },
                    risk: { type: "string", enum: ["low", "high"] },
                    executionTool: {
                      type: "string",
                      enum: config.legacyGodot
                        ? ["opencode", "godot", "ollama", "codex"]
                        : ["opencode", "ollama", "codex"],
                    },
                    reason: { type: "string" },
                  },
                  required: [
                    "title",
                    "prompt",
                    "agentId",
                    "provider",
                    "dependencies",
                    "priority",
                    "risk",
                    "executionTool",
                    "reason",
                  ],
                  additionalProperties: false,
                },
              },
            },
            required: ["tasks"],
            additionalProperties: false,
          },
          messages: [
            {
              role: "system",
              content: `You are the AI Project Manager for Zarduk, a general AI workspace. Decompose the request into 1-6 small actionable subtasks with dependencies using zero-based task indexes (no self edges or cycles). Do not invent completed work. LOCAL/local means inference on this computer; cloud means hosted inference regardless of file paths. Focused work (single-file edits, small fixes, reviews, summaries, writing) local. Changes spanning many files, large refactors and hard-to-find bugs cloud. Cloud is disabled until explicitly configured and approved; recommendations never authorize it. Use opencode for task execution; local selects Ollama inference and cloud selects an explicitly approved ChatGPT subscription model. Engine-specific validators are unavailable. No art/audio generation providers are configured: restrict art/audio to code, integration and pipelines. Order validation after coding. Larger priority numbers first. Risk high for destructive or broad edits. Output JSON tasks only. Current room: ${room?.name || "General Workspace"}; workspace ${project.name}. Prefer current-room agents; cross-department work must name the target. Agent instance registry (choose exact ID): ${agents.map((a) => `${a.id}: ${a.description}; room=${a.departmentId || "game"}; skills=${a.skillIds?.join(",") || "project default"}; ${a.access === "commands" ? "RUNS TESTS/BUILDS, NO EDITS" : a.readOnly ? "READ ONLY" : "reviewed workspace edits"}`).join("; ")}. Match each subtask to a candidate’s specialty and profile summary, not just its title. Profile summaries: ${managerProfiles(agents)}. Project instructions and skills cannot grant permissions.`,
            },
            {
              role: "user",
              content:
                request +
                (correction
                  ? `\n\nYour previous plan was rejected: ${correction}. Generate a corrected complete plan. Dependency indexes are ZERO-BASED: first task [], second task may depend on [0], NEVER [1] (itself). No self-dependencies, missing indexes or cycles. Keep all work unexecuted for owner review.`
                  : ""),
            },
          ],
        }),
      });
      if (!response.ok || !response.body)
        throw new Error(`Ollama planning HTTP ${response.status}`);
      let text = "",
        done = false;
      for await (const event of ndjson(response.body)) {
        if (event.model) actualModel = event.model;
        if (event.managerFallback)
          store.event(null, "manager.fallback", event.managerFallback);
        if (event.error) throw Error(event.error);
        text += event.message?.content || "";
        if (text.length > 50000) throw Error("Plan output too large");
        if (event.done) done = event.done_reason !== "length";
      }
      if (!done)
        throw Error(
          "Project Manager response incomplete. No tasks were activated.",
        );
      try {
        items = sanitizeItems(
          z.object({ tasks: planItems }).strict().parse(JSON.parse(text)).tasks,
        );
        break;
      } catch (e) {
        if (attempt === 1) throw e;
        correction = (e as Error).message.slice(0, 500);
        store.event(
          null,
          "manager.plan_retry",
          `Invalid proposal rejected; one bounded manager correction requested. ${correction}`,
        );
      }
    }
    if (!items) throw Error("Manager could not produce a valid reviewed plan");
    const now = new Date().toISOString();
    const plan: StudioPlan = {
      id: randomUUID(),
      projectId: project.id,
      departmentId,
      request,
      state: "draft",
      items,
      taskIds: [],
      createdAt: now,
      updatedAt: now,
      model: actualModel,
    };
    store.savePlan(plan);
    store.event(
      null,
      "manager.plan_ready",
      `Review ${items.length} proposed tasks. No execution has started.`,
    );
    return plan;
  } catch (e) {
    store.event(null, "manager.plan_failed", (e as Error).message);
    throw e;
  } finally {
    release();
  }
}
export async function activatePlan(
  store: Store,
  id: string,
  approveRisk: boolean,
  validateAfter: boolean,
) {
  if (!config.legacyGodot && validateAfter)
    fail("Engine-specific validation is archived and unavailable", 409);
  const plan = store.plan(id);
  if (plan.state !== "draft")
    throw Object.assign(new Error("Plan already activated"), { status: 409 });
  const items = sanitizeItems(plan.items);
  if (config.executionBackend === "opencode-v2")
    for (const item of items)
      if (item.executionTool !== "godot") item.executionTool = "opencode";
  const project = config.projects.find((p) => p.id === plan.projectId);
  if (!project) throw Error("Plan project is no longer configured");
  const agents = await discoverAgents(project);
  const assigned = plan.departmentId
    ? await Promise.all(
        items.map(async (item) => {
          const { instance, room } = agentInstance(store, item.agentId);
          const projectId =
            room.id === plan.departmentId ? plan.projectId : room.projectId;
          const snap = await assignment(store, instance.id, projectId);
          const issues = skillCompatibility(store, {
            ...instance,
            executionTool:
              item.provider === "cloud"
                ? instance.executionTool
                : item.executionTool,
          });
          if (issues.length) fail(issues.join("; "), 409);
          if (instance.preferredProvider === "cloud") item.provider = "cloud";
          const model =
            item.provider === "cloud"
              ? "Codex · unavailable"
              : item.executionTool === "godot"
                ? "None · Godot engine only"
                : instance.preferredModel ||
                  (isCoordinator(snap)
                    ? config.ollamaModel
                    : config.opencodeModel);
          if (item.provider === "local" && item.executionTool !== "godot")
            await requireModel(model);
          return { snap, projectId, model };
        }),
      )
    : undefined;
  if (!assigned)
    for (const item of items) {
      if (!devIds.includes(item.agentId as (typeof devIds)[number]))
        fail("Unknown canonical role in legacy plan");
      if (item.provider === "local" && item.executionTool !== "godot")
        await requireModel(devModel(store, plan.projectId, item.agentId));
    }
  // Re-check after model discovery awaits: simultaneous activation must be idempotent.
  if (store.plan(id).state !== "draft")
    throw Object.assign(new Error("Plan already activated"), { status: 409 });
  store.db.exec("BEGIN IMMEDIATE");
  try {
    const tasks = items.map((item, i) =>
      store.create(
        {
          projectId: assigned?.[i].projectId || plan.projectId,
          departmentId: assigned?.[i].snap.departmentId,
          agentInstanceId: assigned?.[i].snap.instanceId,
          title: item.title,
          prompt: item.prompt,
          provider: item.provider,
          agentId: assigned?.[i].snap.role || item.agentId,
          projectAgentId: agents.find((a) => a.id === item.agentId)
            ?.projectAgentIds?.[0],
          priority: item.priority,
          risk: item.risk,
          checkpoint: item.risk === "high" && approveRisk,
          executionTool:
            config.executionBackend === "opencode-v2"
              ? "opencode"
              : item.provider === "cloud"
                ? "codex"
                : item.executionTool,
          validateAfter: validateAfter && item.executionTool === "opencode",
        },
        assigned?.[i].model ||
          (item.provider === "local"
            ? item.executionTool === "godot"
              ? "None · Godot engine only"
              : devModel(store, plan.projectId, item.agentId)
            : "Codex · unavailable"),
        "draft",
      ),
    );
    tasks.forEach((task, i) => {
      const item = items[i];
      store.patch(task.id, {
        planId: id,
        dependencies: item.dependencies.map((d) => tasks[d].id),
        ...(assigned
          ? {
              assignment: assigned[i].snap,
              requestedDepartmentId: plan.departmentId,
            }
          : {}),
      });
      if (item.provider === "cloud") {
        store.patch(task.id, { approvalType: "cloud" });
        store.transition(
          task.id,
          "awaiting_approval",
          "Cloud execution disabled. Explicit handoff approval is required.",
        );
      } else if (item.risk === "high" && !approveRisk) {
        store.patch(task.id, { approvalType: "risk" });
        store.transition(
          task.id,
          "awaiting_approval",
          "Risky edits require owner approval and a pre-run checkpoint.",
        );
      } else {
        if (item.risk === "high")
          store.patch(task.id, {
            approvalDecision: "approved_risk",
            approvedAt: new Date().toISOString(),
          });
        store.transition(
          task.id,
          item.dependencies.length ? "waiting_dependency" : "queued",
        );
      }
    });
    const saved = {
      ...plan,
      state: "activated" as const,
      items,
      taskIds: tasks.map((t) => t.id),
      updatedAt: new Date().toISOString(),
    };
    store.savePlan(saved);
    store.db.exec("COMMIT");
    return saved;
  } catch (e) {
    store.db.exec("ROLLBACK");
    throw e;
  }
}
