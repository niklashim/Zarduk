import { isCoordinator } from "../../../packages/shared/src/devs.js";
import { defaultRoomPermissions } from "../../../packages/shared/src/local-agents.js";
import { installAgencyLibrary } from "./bundled-agency.js";
import type { Express } from "express";
import { StudioIntake, studioRequestInput } from "./studio-intake.js";
import { StudioEpics } from "./studio-epics.js";
import type { RoutingDecision } from "../../../packages/shared/src/types.js";
import { createStudio } from "./studios.js";
import { suggestTeamFor } from "./team-suggestions.js";
import { pinContext } from "./context-models.js";
import { decideNote, suggestions, withNote } from "./project-notes.js";
import {
  listDocs,
  listFolder,
  readDocImage,
  readFileText,
} from "./project-docs.js";
import {
  GUIDANCE_READ_CHARS,
  draftGuidance,
  readGuidance,
} from "./project-guidance.js";
import { swapTarget } from "../../../packages/shared/src/profile-swaps.js";
import { instructionHistory } from "./instructions.js";
import {
  previewTeamUpgrade,
  applyTeamUpgrade,
  teamUpgradeChanges,
} from "./agency-team.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Store } from "./store.js";
import type { TaskManager } from "./tasks.js";
import {
  departmentSchema,
  instanceSchema,
  templateSchema,
  skillSchema,
  presetSchema,
  type AgentInstance,
  type Organization,
} from "../../../packages/shared/src/organization.js";
import { taskInput } from "../../../packages/shared/src/types.js";
import {
  containsSecrets,
  redactSecrets,
} from "../../../packages/shared/src/secrets.js";
import { gateway } from "./opencode-v2.js";
import { hostFolderRoutes } from "./host-folders-api.js";
import { config } from "./config.js";
import { requireModel, installedModels, hasModel } from "./models.js";
import {
  organization,
  seedOrganization,
  department,
  agentInstance,
  registryDefinitions,
  createInstanceTask,
  saveInstance,
  expandSkills,
  skillCompatibility,
  newId,
  fail,
} from "./organization.js";
import {
  discoverAgency,
  previewAgency,
  importAgency,
  agencyImportJobs,
  startAgencyImport,
  recoverAgencyImports,
} from "./agency.js";
import { classify } from "./router.js";
import { inference } from "./inference.js";
import { migrateGeneralWorkspace } from "./workspace-migration.js";
import {
  instructionDocument,
  proposeInstructions,
  decideInstructions,
} from "./instructions.js";
import {
  schedulerResources,
  defaultSchedulerPolicy,
  modelCapabilities,
} from "./scheduler.js";
export const configSchema = z
  .object({
    version: z.literal(1),
    departments: z.array(departmentSchema).max(30),
    templates: z.array(templateSchema).max(2000),
    instances: z.array(instanceSchema).max(150),
    skills: z.array(skillSchema).max(100),
    presets: z.array(presetSchema).max(50),
  })
  .strict();
function importValidation(store: Store, raw: unknown) {
  const data = configSchema.parse(raw);
  for (const key of [
    "departments",
    "templates",
    "instances",
    "skills",
    "presets",
  ] as const) {
    const ids = data[key].map((r) => r.id);
    if (new Set(ids).size !== ids.length)
      fail(`Duplicate ${key} IDs in import`);
  }
  if (containsSecrets(JSON.stringify(data)))
    fail("Configuration contains secret material");
  const org = organization(store),
    departments = new Set(data.departments.map((d) => d.id)),
    templates = new Set(data.templates.map((t) => t.id)),
    skills = new Set([
      ...org.skills.map((s) => s.id),
      ...data.skills.map((s) => s.id),
    ]);
  for (const d of data.departments)
    if (!config.projects.some((p) => p.id === d.projectId))
      fail(
        `Workspace ${d.projectId} must be configured and mounted by the owner first`,
      );
  for (const a of data.instances) {
    if (!departments.has(a.departmentId) || !templates.has(a.templateId))
      fail("Imported instances must reference included rooms/templates");
  }
  for (const t of data.templates)
    for (const id of t.skillIds)
      if (!skills.has(id)) fail(`Template references unknown skill ${id}`);
  for (const s of data.skills)
    for (const id of s.dependencies)
      if (!skills.has(id)) fail(`Skill dependency ${id} is missing`);
  const allSkills = [
    ...org.skills.filter((s) => !data.skills.some((i) => i.id === s.id)),
    ...data.skills,
  ];
  const visiting = new Set<string>(),
    done = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) fail("Skill dependency cycle in import");
    if (done.has(id)) return;
    visiting.add(id);
    allSkills.find((s) => s.id === id)?.dependencies.forEach(visit);
    visiting.delete(id);
    done.add(id);
  }
  data.skills.forEach((s) => visit(s.id));
  for (const a of data.instances)
    for (const id of a.skillIds)
      if (!skills.has(id)) fail(`Instance references unknown skill ${id}`);
  for (const p of data.presets)
    for (const id of p.skillIds)
      if (!skills.has(id)) fail(`Preset references unknown skill ${id}`);
  return data;
}
export function organizationApi(
  app: Express,
  store: Store,
  manager: TaskManager,
) {
  const fresh =
    !config.legacyGodot && !store.setting("organization:seeded", false);
  seedOrganization(store, !fresh);
  migrateGeneralWorkspace(store, fresh);
  installAgencyLibrary(store);
  recoverAgencyImports(store);
  app.get("/api/projects/:id/guidance", async (req, res) => {
    const project =
      config.projects.find((p) => p.id === req.params.id) ||
      fail("Unknown project", 404);
    res.json({
      ...(await readGuidance(project)),
      readChars: GUIDANCE_READ_CHARS,
      suggestions: suggestions(store, project.id),
    });
  });
  // Owner decision on a project note an agent suggested. Accepting adds the
  // line to AGENTS.md; agents can never edit that file themselves.
  app.post("/api/projects/:id/guidance/suggestions/:note", async (req, res) => {
    const { decision } = z
      .object({ decision: z.enum(["accept", "dismiss"]) })
      .strict()
      .parse(req.body);
    const project =
      config.projects.find((p) => p.id === req.params.id) ||
      fail("Unknown project", 404);
    const note =
      suggestions(store, project.id).find((s) => s.id === req.params.note) ||
      fail("This suggestion is no longer waiting", 404);
    if (decision === "accept") {
      const current = await readGuidance(project);
      await manager.worker("/projects/guidance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          markdown: withNote(current.markdown, note.text),
          expectedDigest: current.digest,
        }),
      });
      store.event(
        note.taskId,
        "project.guidance_updated",
        `Owner added a project note to AGENTS.md: ${note.text}`,
      );
    }
    decideNote(store, project.id, note.id);
    res.json({
      ...(await readGuidance(project)),
      readChars: GUIDANCE_READ_CHARS,
      suggestions: suggestions(store, project.id),
    });
  });
  // The Files page: browse the project, read documents and edit files.
  const projectOf = (id: string) =>
    config.projects.find((p) => p.id === id) || fail("Unknown project", 404);
  app.get("/api/projects/:id/docs", async (req, res) =>
    res.json(await listDocs(projectOf(req.params.id))),
  );
  app.get("/api/projects/:id/files", async (req, res) =>
    res.json(
      await listFolder(projectOf(req.params.id), String(req.query.dir || "")),
    ),
  );
  app.get("/api/projects/:id/files/content", async (req, res) =>
    res.json(
      await readFileText(
        projectOf(req.params.id),
        String(req.query.path || ""),
      ),
    ),
  );
  app.get("/api/projects/:id/files/image", async (req, res) => {
    const image = await readDocImage(
      projectOf(req.params.id),
      String(req.query.path || ""),
    );
    // Project files are untrusted: an SVG opened directly must not run scripts.
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Cache-Control", "private, max-age=60");
    res.type(image.type).send(image.data);
  });
  // Pass the worker's own reason and status on (changed file, busy project).
  const ownerFile = (route: string, body: unknown) =>
    manager
      .worker(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      .catch((error: Error) => {
        const [, status, text] =
          error.message.match(/^Worker (\d+): ([\s\S]*)$/) || [];
        let reason = error.message;
        try {
          reason = JSON.parse(text).error || reason;
        } catch {
          /* not a JSON answer */
        }
        return fail(reason, Number(status) || 502);
      });
  app.post("/api/projects/:id/files/op", async (req, res) => {
    const input = z
      .object({
        op: z.enum(["create", "rename", "delete"]),
        path: z.string().trim().min(1).max(1000),
        to: z.string().trim().min(1).max(1000).optional(),
      })
      .strict()
      .parse(req.body);
    const project = projectOf(req.params.id);
    const response = await ownerFile("/projects/file-op", {
      projectId: project.id,
      ...input,
    });
    const result = (await response.json()) as { path: string };
    store.event(
      null,
      "files.owner_edit",
      input.op === "create"
        ? `Owner created ${result.path} in workspace ${project.id}.`
        : input.op === "delete"
          ? `Owner deleted ${input.path} in workspace ${project.id}.`
          : `Owner renamed ${input.path} to ${result.path} in workspace ${project.id}.`,
    );
    res.json(result);
  });
  app.post("/api/projects/:id/files/content", async (req, res) => {
    const input = z
      .object({
        path: z.string().min(1).max(1000),
        text: z.string().max(1100000),
        expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .parse(req.body);
    const project = projectOf(req.params.id);
    const response = await ownerFile("/projects/file", {
      projectId: project.id,
      ...input,
    });
    store.event(
      null,
      "files.owner_edit",
      `Owner edited ${input.path} in workspace ${project.id}.`,
    );
    res.json(await response.json());
  });
  // A starter AGENTS.md from the project's own files (commands that exist,
  // a few short rules). Nothing is saved until the owner reviews it.
  app.get("/api/projects/:id/guidance/draft", async (req, res) => {
    const project =
      config.projects.find((p) => p.id === req.params.id) ||
      fail("Unknown project", 404);
    const draft = await draftGuidance(project);
    res.json({ markdown: redactSecrets(draft.markdown) });
  });
  app.post("/api/projects/:id/guidance", async (req, res) => {
    const input = z
      .object({
        markdown: z.string().max(200000),
        expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .parse(req.body);
    if (!config.projects.some((p) => p.id === req.params.id))
      fail("Unknown project", 404);
    const response = await manager.worker("/projects/guidance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: req.params.id, ...input }),
    });
    store.event(
      null,
      "project.guidance_updated",
      `Owner updated AGENTS.md for workspace ${req.params.id}. New tasks use it; earlier tasks keep the version they ran with.`,
    );
    res.json({ ...(await response.json()), readChars: GUIDANCE_READ_CHARS });
  });
  app.post("/api/projects/browse", async (req, res) => {
    if (config.executionBackend !== "opencode-v2")
      fail("Project browser requires the OpenCode Docker backend", 409);
    const input = z
      .object({ relativePath: z.string().max(2000).default("") })
      .strict()
      .parse(req.body);
    res.json(await gateway("/projects/browse", input));
  });
  app.post("/api/projects/register", async (req, res) => {
    // relativePath: inside PROJECTS_ROOT; sharedPath: a folder on this Mac
    // mounted by the host bridge (see host-folders-api.ts).
    const input = z
      .union([
        z.object({ relativePath: z.string().max(2000) }).strict(),
        z.object({ sharedPath: z.string().max(400) }).strict(),
      ])
      .parse(req.body);
    const project = await gateway("/projects/register", input);
    config.projects = await gateway("/projects");
    store.event(
      null,
      "project.registered",
      `Project available: ${project.name}`,
    );
    res.json(project);
  });
  const assertProjectUnused = (id: string) => {
    if (
      organization(store).departments.some(
        (d) => !d.disabled && d.projectId === id,
      ) ||
      store
        .tasks()
        .some(
          (t) =>
            t.projectId === id &&
            !["completed", "failed", "cancelled", "interrupted"].includes(
              t.state,
            ),
        )
    )
      fail(
        "Choose another project for its rooms and finish pending work before archiving",
        409,
      );
  };
  hostFolderRoutes(app, store, assertProjectUnused);
  app.post("/api/projects/:id/archive", async (req, res) => {
    const id = req.params.id;
    assertProjectUnused(id);
    const result = await gateway("/projects/archive", { id });
    config.projects = await gateway("/projects");
    store.event(
      null,
      "project.archived",
      "Project removed from picker; files and task history retained",
    );
    res.json(result);
  });
  app.post("/api/org/team/upgrade/preview", (req, res) => {
    const { changes } = z
      .object({ changes: teamUpgradeChanges })
      .strict()
      .parse(req.body);
    res.json({ changes: previewTeamUpgrade(store, changes) });
  });
  app.post("/api/org/team/upgrade", (req, res) =>
    res.json(applyTeamUpgrade(store, req.body)),
  );
  app.get("/api/org", (_req, res) => res.json(organization(store)));
  app.get("/api/org/templates/:id", (req, res) =>
    res.json(
      organization(store).templates.find((t) => t.id === req.params.id) ||
        fail("Template not found", 404),
    ),
  );
  app.get("/api/org/instances/:id/instructions", async (req, res) =>
    res.json(await instructionDocument(store, req.params.id)),
  );
  app.post("/api/org/instances/:id/instructions/proposals", (req, res) =>
    res.status(201).json(proposeInstructions(store, req.params.id, req.body)),
  );
  app.post(
    "/api/org/instances/:id/instructions/proposals/:revisionId/decision",
    (req, res) =>
      res.json(
        decideInstructions(
          store,
          req.params.id,
          req.params.revisionId,
          req.body,
        ),
      ),
  );
  app.get("/api/org/registry", async (req, res) =>
    res.json(
      await registryDefinitions(
        store,
        typeof req.query.departmentId === "string"
          ? req.query.departmentId
          : undefined,
        typeof req.query.projectId === "string"
          ? req.query.projectId
          : undefined,
        req.query.includeDisabled === "true",
      ),
    ),
  );
  app.post("/api/org/departments", (req, res) => {
    const raw = departmentSchema.parse(req.body);
    if (!config.projects.some((p) => p.id === raw.projectId))
      fail("Choose an existing authorized project ID", 403);
    if (organization(store).departments.some((d) => d.id === raw.id))
      fail("Room ID already exists; use its update endpoint", 409);
    store.saveRecord("department", raw);
    store.event(null, "department.created", raw.name);
    res.status(201).json(raw);
  });
  app.post("/api/org/studios", (req, res) =>
    res.status(201).json(createStudio(store, req.body)),
  );
  // Suggest compact agents from the project's marker files (names and
  // dependency lists only; nothing else is read).
  app.get("/api/org/team-suggestions", async (req, res) => {
    const project =
      config.projects.find((p) => p.id === String(req.query.projectId)) ||
      fail("Choose an authorized workspace", 403);
    res.json({ suggestions: await suggestTeamFor(project.path) });
  });
  app.post("/api/org/departments/:id", (req, res) => {
    const old = department(store, req.params.id),
      next = departmentSchema.parse({ ...old, ...req.body, id: old.id });
    if (!config.projects.some((p) => p.id === next.projectId))
      fail("Workspace must already be authorized", 403);
    store.saveRecord("department", next);
    if (
      next.projectId !== old.projectId ||
      next.executionAccess !== old.executionAccess
    ) {
      for (const a of organization(store).instances.filter(
        (a) => a.departmentId === next.id && !a.removedAt,
      )) {
        const projectTools = next.executionAccess === "project";
        store.saveRecord("instance", {
          ...a,
          executionTool: projectTools ? "opencode" : a.executionTool,
          permissions: {
            ...a.permissions,
            projectIds: [
              ...new Set([...a.permissions.projectIds, next.projectId]),
            ],
            tools: projectTools ? "project" : "restricted",
            ...(projectTools ? { workspace: "edit" } : {}),
          },
          updatedAt: new Date().toISOString(),
        });
      }
    }
    store.event(
      null,
      "department.configured",
      `${next.name} workspace updated; background tasks retain their original workspace`,
    );
    res.json(next);
  });
  app.post("/api/org/instances", async (req, res) => {
    const input = z
      .object({
        templateId: z.string(),
        preferredProvider: z.enum(["local", "cloud"]).default("local"),
        departmentId: z.string(),
        name: z.string().min(1).max(100),
      })
      .strict()
      .parse(req.body);
    const org = organization(store),
      template =
        org.templates.find((t) => t.id === input.templateId) ||
        fail("Unknown template");
    if (template.retired)
      fail("This template belongs to the archived game setup", 409);
    const room = department(store, input.departmentId),
      now = new Date().toISOString();
    const a: AgentInstance = {
      id: newId("agent"),
      templateId: template.id,
      departmentId: room.id,
      name: input.name,
      enabled: true,
      removedAt: null,
      skillIds: expandSkills(store, template.skillIds),
      preferredModel: null,
      preferredProvider: input.preferredProvider,
      executionTool: room.executionAccess === "project" ? "opencode" : "ollama",
      permissions: {
        projectIds: [room.projectId],
        ...defaultRoomPermissions(template, room.executionAccess),
        sensitive: [],
      },
      createdAt: now,
      updatedAt: now,
    };
    res
      .status(201)
      .json(saveInstance(store, a, room.executionAccess === "project"));
  });
  app.post("/api/org/instances/:id/configure", async (req, res) => {
    const old = agentInstance(store, req.params.id, false).instance;
    const input = z
      .object({
        instance: instanceSchema,
        approveWorkspaceEdits: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);
    if (input.instance.id !== old.id) fail("Stable instance ID cannot change");
    if (input.instance.preferredModel) {
      await requireModel(input.instance.preferredModel);
      // Studio's own calls for this agent (planning, manager chat) then use
      // the same context-pinned model as its task runs, so Ollama does not
      // reload the model between planning and execution.
      void pinContext(input.instance.preferredModel);
    }
    res.json(saveInstance(store, input.instance, input.approveWorkspaceEdits));
  });
  // Swap an agent between its compact local edition and its full library
  // profile (when a room moves between local and cloud models). The agent
  // keeps its name, model, permissions, skills and task history.
  app.post("/api/org/instances/:id/swap-profile", (req, res) => {
    const input = z
      .object({
        templateId: z.string().min(1).max(200),
        discardCustomInstructions: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);
    const { instance, template } = agentInstance(store, req.params.id, false);
    const templates = organization(store).templates;
    const allowed = (["local", "cloud"] as const)
      .map((direction) => swapTarget(template, direction, templates))
      .find((t) => t?.id === input.templateId);
    if (!allowed)
      fail("That profile isn't a local/cloud counterpart of this agent", 409);
    // Edited = the owner approved an instruction change that produced this
    // agent's current profile (version names alone are not reliable).
    const custom = instructionHistory(store, instance.id).some(
      (r) => r.status === "approved" && r.templateId === template.id,
    );
    if (custom && !input.discardCustomInstructions)
      fail(
        `${instance.name} has edited instructions. Confirm replacing them, or edit the new profile afterwards.`,
        409,
      );
    const saved = saveInstance(
      store,
      {
        ...instance,
        templateId: allowed.id,
        updatedAt: new Date().toISOString(),
      },
      false,
      { allowTemplateChange: true },
    );
    store.event(
      null,
      "agent.profile_swapped",
      `${instance.name} now uses the ${allowed.discipline === "local" ? "compact local" : "full"} profile “${allowed.name}”. Earlier tasks keep their original instructions.`,
    );
    res.json(saved);
  });
  app.post("/api/org/instances/:id/clone", (req, res) => {
    const old = agentInstance(store, req.params.id, false).instance;
    const { name } = z
      .object({ name: z.string().min(1).max(100) })
      .strict()
      .parse(req.body);
    const room = department(store, old.departmentId),
      now = new Date().toISOString();
    res.status(201).json(
      saveInstance(
        store,
        {
          ...old,
          id: newId("agent"),
          name,
          enabled: true,
          removedAt: null,
          permissions: {
            projectIds: [room.projectId],
            workspace: room.executionAccess === "project" ? "edit" : "read",
            tools:
              room.executionAccess === "project" ? "project" : "restricted",
            sensitive: [],
          },
          createdAt: now,
          updatedAt: now,
        },
        room.executionAccess === "project",
      ),
    );
  });
  app.post("/api/org/instances/:id/remove", (req, res) => {
    const { instance: a } = agentInstance(store, req.params.id, false);
    if (inference.activity?.endsWith(`/${a.id}`))
      fail(
        "Wait for or stop the active manager request before archiving this instance",
        409,
      );
    if (
      store
        .tasks()
        .some(
          (t) =>
            t.agentInstanceId === a.id &&
            ["connecting", "running", "validating"].includes(t.state),
        )
    )
      fail(
        "Wait for or cancel the active task before archiving this instance",
        409,
      );
    store.saveRecord("instance", {
      ...a,
      enabled: false,
      removedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    store.event(
      null,
      "instance.removed",
      `${a.name} archived; task history retained`,
    );
    res.json({ removed: true });
  });
  app.post("/api/org/instances/:id/skills", (req, res) => {
    const { skillIds, includeDependencies } = z
      .object({
        skillIds: z.array(z.string()).max(24),
        includeDependencies: z.boolean().default(true),
      })
      .strict()
      .parse(req.body);
    const { instance: a } = agentInstance(store, req.params.id, false),
      ids = includeDependencies ? expandSkills(store, skillIds) : skillIds;
    // Invalid capability declarations may be inspected but never execute.
    const next = {
      ...a,
      skillIds: [...new Set(ids)],
      updatedAt: new Date().toISOString(),
    };
    const issues = skillCompatibility(store, next);
    store.saveRecord("instance", next);
    store.event(
      null,
      "skills.assigned",
      `${a.name}: ${next.skillIds.join(", ") || "none"}; ${issues.length} compatibility issue(s); no permissions changed`,
    );
    res.json({ instance: next, issues });
  });
  app.post("/api/org/skills", (req, res) => {
    const skill = skillSchema.parse(req.body);
    if (skill.kind !== "instruction" || skill.integration)
      fail(
        "Custom executable integrations cannot be installed through skill text",
        403,
      );
    if (containsSecrets(skill.instructions))
      fail("Secret material is not accepted in skills");
    if (organization(store).skills.some((s) => s.id === skill.id))
      fail("Skill ID is immutable; create a new version ID", 409);
    store.saveRecord("skill", skill);
    store.event(null, "skill.created", skill.name);
    res.status(201).json(skill);
  });
  app.post("/api/org/presets", (req, res) => {
    const preset = presetSchema.parse(req.body);
    expandSkills(store, preset.skillIds);
    if (organization(store).presets.some((p) => p.id === preset.id))
      fail("Preset ID already exists", 409);
    store.saveRecord("preset", preset);
    store.event(null, "preset.created", preset.name);
    res.status(201).json(preset);
  });
  app.post("/api/org/tasks", async (req, res) => {
    const { requestedDepartmentId, approveDelegation, ...raw } = req.body;
    const input = taskInput.parse(raw);
    if (containsSecrets(input.prompt))
      fail("Secret material is not accepted in task prompts");
    const context = z
      .object({
        requestedDepartmentId: z.string().optional(),
        approveDelegation: z.boolean().default(false),
      })
      .parse({ requestedDepartmentId, approveDelegation });
    const task = await createInstanceTask(store, input, context);
    res.status(201).json(task);
    manager.pump();
  });
  const routeStudioRequest = async (
    raw: unknown,
    signal?: AbortSignal,
    approvedManagerModel?: string,
  ): Promise<RoutingDecision> => {
    const input = z
      .object({
        departmentId: z.string(),
        projectId: z.string(),
        prompt: z.string().trim().min(1).max(8000),
        crossDepartment: z.boolean().default(false),
        executionMode: z.enum(["auto", "local", "codex"]).default("auto"),
      })
      .strict()
      .parse(raw);
    const room = department(store, input.departmentId);
    if (containsSecrets(input.prompt))
      fail("Secret material is not accepted in prompts");
    if (!config.projects.some((p) => p.id === input.projectId))
      fail("Unknown workspace");
    const org = organization(store),
      definitions = await registryDefinitions(
        store,
        input.crossDepartment ? undefined : room.id,
        input.crossDepartment ? undefined : input.projectId,
      );
    const installed =
      input.executionMode === "codex" ||
      (config.executionBackend === "opencode-v2" &&
        input.executionMode === "auto")
        ? []
        : await installedModels();
    const candidates = definitions.filter((d) => {
      const a = org.instances.find((i) => i.id === d.id)!;
      return (
        ((config.executionBackend === "opencode-v2" &&
          input.executionMode === "auto") ||
          input.executionMode === "codex" ||
          (input.executionMode === "auto" && a.preferredProvider === "cloud") ||
          a.executionTool === "godot" ||
          hasModel(
            installed,
            a.preferredModel ||
              (isCoordinator(d) ? config.ollamaModel : config.opencodeModel),
          )) &&
        (input.executionMode !== "local" || a.executionTool !== "codex") &&
        !skillCompatibility(store, a).length &&
        (a.departmentId !== room.id ||
          a.permissions.projectIds.includes(input.projectId))
      );
    });
    if (!candidates.length)
      fail("No compatible enabled agents are available", 409);
    const profiles = candidates.map((a) => ({
      ...a,
      description: `${a.description}; department=${a.departmentId}; workspace=${org.departments.find((d) => d.id === a.departmentId)?.projectId}; skills=${a.skillIds?.join(",") || "none"}; tool=${org.instances.find((i) => i.id === a.id)?.executionTool}; ${a.access === "commands" ? "runs tests/builds; no edits" : a.readOnly ? "read-only; no edits" : "bounded workspace edits"}`,
    }));
    const pm = org.instances.find(
      (a) =>
        a.departmentId === room.id &&
        isCoordinator(org.templates.find((t) => t.id === a.templateId)) &&
        a.enabled &&
        !a.removedAt,
    );
    const decision = await classify(
      input.projectId,
      `Current department: ${room.name}. Prefer its agents unless user intent or required skills clearly need another room.\nUser request: ${input.prompt}`,
      profiles,
      pm?.preferredModel || config.ollamaModel,
      `${approvedManagerModel ? "codex routing" : "task routing"} · ${room.id}/${pm?.id || "system_manager"}`,
      signal,
      approvedManagerModel,
      input.executionMode === "local",
    );
    const target = agentInstance(store, decision.agentId),
      projectId =
        target.room.id === room.id ? input.projectId : target.room.projectId;
    const reviewedAgents = profiles.map((a) => ({
      id: a.id,
      name: a.name || a.id,
      templateId: a.templateId,
      characters: (a.profileMarkdown || a.instructions).length,
      digest: createHash("sha256")
        .update(a.profileMarkdown || a.instructions)
        .digest("hex"),
    }));
    store.event(
      null,
      "manager.profiles_reviewed",
      `Matched against ${reviewedAgents.length} agent profile summaries in ${room.name}: ${reviewedAgents.map((a) => a.name).join(", ")}`,
    );
    const result = {
      ...decision,
      reviewedAgents,
      prompt: input.prompt,
      departmentId: room.id,
      agentInstanceId: target.instance.id,
      targetDepartmentId: target.room.id,
      targetProjectId: projectId,
      constraints: [
        `${target.instance.permissions.workspace} workspace policy`,
        ...skillCompatibility(store, target.instance),
        "Shared execution concurrency: 1; cloud tasks require explicit owner approval",
        "Provider availability, permissions and resource policy checked again before execution",
        ...(input.executionMode === "auto" &&
        target.instance.preferredProvider === "cloud"
          ? [
              "Agent prefers CLOUD; explicit execution or handoff approval is required",
            ]
          : []),
      ],
    };
    if (
      input.executionMode === "auto" &&
      target.instance.preferredProvider === "cloud"
    ) {
      result.provider = "cloud";
      result.reason +=
        " Room execution preference: specialists run through the approved Codex subscription.";
    }
    if (input.executionMode !== "auto") {
      result.provider = input.executionMode === "codex" ? "cloud" : "local";
      result.reason = `Owner selected ${input.executionMode === "codex" ? "Codex hosted inference" : "Ollama local inference"}; assigned ${target.instance.name}. ${decision.reason}`;
      result.policyOverride = false;
    }
    const fallback =
      !!approvedManagerModel && decision.model.startsWith("ollama/");
    if (fallback) {
      result.provider = "local";
      result.reason =
        "Cloud usage limit reached. Local manager assigned " +
        target.instance.name +
        ". " +
        decision.reason;
      store.event(null, "provider.fallback", result.reason);
    }
    const reviewed = {
      ...result,
      executionMode: fallback ? ("local" as const) : input.executionMode,
    };
    store.saveProposal(reviewed);
    store.event(
      null,
      "routing.completed",
      `${room.name} → ${target.room.name} / ${target.instance.name} · ${result.provider}`,
    );
    return reviewed;
  };
  app.post("/api/org/route", async (req, res) =>
    res.json(await routeStudioRequest(req.body)),
  );
  const intake = new StudioIntake(store, manager, routeStudioRequest);
  const epics = new StudioEpics(store, intake);
  app.post("/api/studio/requests", (req, res) => {
    if (req.body?.epic === true) {
      const { epic, ...input } = studioRequestInput
        .extend({ epic: z.literal(true) })
        .parse(req.body);
      res.status(202).json(epics.submit(input));
      return;
    }
    res.status(202).json(intake.submit(req.body));
  });
  app.post("/api/studio/epics/:id/decision", (req, res) =>
    res.json(epics.ownerDecision(req.params.id, req.body)),
  );
  app.post("/api/studio/requests/recover", (req, res) => {
    const { proposalIds } = z
      .object({ proposalIds: z.array(z.string().uuid()).min(1).max(10) })
      .strict()
      .parse(req.body);
    res.status(202).json(proposalIds.map((id) => intake.recoverProposal(id)));
  });
  app.post("/api/tasks/:id/approve-plan", (req, res) =>
    res.json(intake.approve(req.params.id, req.body)),
  );
  app.post("/api/tasks/:id/approve-manager", async (req, res) => {
    const task = store.task(req.params.id);
    res.json(
      await (task.epic ? epics : intake).approveManager(task.id, req.body),
    );
  });
  app.get("/api/org/agency", async (req, res) =>
    res.json(await discoverAgency(store, req.query.refresh === "true")),
  );
  app.post("/api/org/agency/preview", async (req, res) => {
    const input = z
      .object({
        path: z.string().max(300),
        revision: z.string().regex(/^[a-f0-9]{40}$/),
      })
      .strict()
      .parse(req.body);
    res.json(await previewAgency(store, input.path, input.revision));
  });
  app.post("/api/org/agency/import", (req, res) => {
    const input = z
      .object({ templateId: z.string(), confirm: z.literal(true) })
      .strict()
      .parse(req.body);
    res.status(201).json(importAgency(store, input.templateId));
  });
  app.get("/api/org/agency/imports", (_req, res) =>
    res.json(agencyImportJobs(store)),
  );
  app.post("/api/org/agency/import-all", async (req, res) => {
    const input = z
      .object({
        revision: z.string().regex(/^[a-f0-9]{40}$/),
        confirm: z.literal(true),
      })
      .strict()
      .parse(req.body);
    res.status(202).json(await startAgencyImport(store, input.revision));
  });
  app.get("/api/org/export", (_req, res) =>
    res.json({ version: 1, ...organization(store) }),
  );
  app.post("/api/org/config/preview", (req, res) => {
    const data = importValidation(store, req.body);
    res.json({
      counts: Object.fromEntries(
        Object.entries(data)
          .filter(([k]) => k !== "version")
          .map(([k, v]) => [k, (v as unknown[]).length]),
      ),
      warnings: [
        "Imported IDs are remapped; existing records and customizations stay intact.",
        "Imported instances start disabled, read-only, scoped to their room workspace; sensitive permissions are removed.",
      ],
    });
  });
  app.post("/api/org/config/import", (req, res) => {
    const { configuration, confirm } = z
      .object({ configuration: z.unknown(), confirm: z.literal(true) })
      .strict()
      .parse(req.body);
    const data = importValidation(store, configuration);
    void confirm;
    const maps = {
      department: new Map(data.departments.map((d) => [d.id, newId("room")])),
      template: new Map(data.templates.map((t) => [t.id, newId("template")])),
      skill: new Map(data.skills.map((s) => [s.id, newId("skill")])),
    };
    const skills = (ids: string[]) => ids.map((id) => maps.skill.get(id) || id);
    store.db.exec("BEGIN IMMEDIATE");
    try {
      for (const d of data.departments)
        store.saveRecord("department", {
          ...d,
          id: maps.department.get(d.id)!,
          name: `${d.name} · imported`,
        });
      for (const s of data.skills)
        store.saveRecord("skill", {
          ...s,
          id: maps.skill.get(s.id)!,
          dependencies: skills(s.dependencies),
        });
      for (const t of data.templates)
        store.saveRecord("template", {
          ...t,
          id: maps.template.get(t.id)!,
          skillIds: skills(t.skillIds),
        });
      for (const a of data.instances) {
        const room = data.departments.find((d) => d.id === a.departmentId)!;
        store.saveRecord("instance", {
          ...a,
          id: newId("agent"),
          templateId: maps.template.get(a.templateId)!,
          departmentId: maps.department.get(a.departmentId)!,
          enabled: false,
          removedAt: null,
          skillIds: skills(a.skillIds),
          permissions: {
            workspace: "read",
            projectIds: [room.projectId],
            sensitive: [],
          },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      for (const p of data.presets)
        store.saveRecord("preset", {
          ...p,
          id: newId("preset"),
          skillIds: skills(p.skillIds),
        });
      store.db.exec("COMMIT");
    } catch (e) {
      store.db.exec("ROLLBACK");
      throw e;
    }
    store.event(
      null,
      "organization.imported",
      "Configuration imported into new rooms with disabled read-only instances",
    );
    res.status(201).json({ imported: true });
  });
  app.get("/api/org/model-capabilities", async (req, res) => {
    const model = z.string().min(1).max(160).parse(req.query.model);
    await requireModel(model);
    res.json({
      model,
      capabilities: await modelCapabilities(model),
      source: "Ollama /api/show; null means unavailable, not inferred",
    });
  });
  app.get("/api/org/scheduler", async (_req, res) => {
    try {
      res.json(await schedulerResources(store));
    } catch (e) {
      res.json({
        policy: store.setting("scheduler:policy", defaultSchedulerPolicy),
        error: (e as Error).message,
        active: [],
      });
    }
  });
  app.post("/api/org/scheduler", (req, res) => {
    const policy = z
      .object({
        concurrency: z.literal(1),
        localMemoryBudgetBytes: z
          .number()
          .int()
          .min(1024 ** 3)
          .max(64 * 1024 ** 3),
        cloudTaskLimit: z.union([z.literal(0), z.literal(1)]),
      })
      .strict()
      .parse(req.body);
    store.saveSetting("scheduler:policy", policy);
    store.event(
      null,
      "scheduler.configured",
      `Owner resource policy updated; shared concurrency 1 and approved cloud concurrency ${policy.cloudTaskLimit}`,
    );
    manager.pump();
    res.json(policy);
  });
  app.get("/api/org/usage", (_req, res) => {
    const rows = store.tasks().map((t) => ({
      taskId: t.id,
      departmentId: t.departmentId || "game",
      agentInstanceId: t.agentInstanceId || t.agentId,
      provider: t.provider,
      model: t.model,
      usage: t.usage || null,
      cost: null,
    }));
    res.json({
      rows,
      scope:
        "Provider-reported task usage only; absent telemetry is null, monetary costs unavailable",
    });
  });
  return { intake, epics };
}
