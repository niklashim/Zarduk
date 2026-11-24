import type { Store } from "./store.js";
import { config } from "./config.js";
import { organization } from "./organization.js";
import type {
  AgentTemplate,
  AgentInstance,
  AgentSkill,
} from "../../../packages/shared/src/organization.js";

// Additive, one-time product migration. Frozen task assignments and old template
// bodies are retained. Old project IDs are not redirected into a new workspace.
export function migrateGeneralWorkspace(store: Store, managerOnly = false) {
  if (config.legacyGodot) return;
  if (store.setting("workspace:general:v1", false)) {
    if (!store.setting("workspace:eventStart", 0)) {
      const row = store.db
        .prepare(
          "SELECT id FROM events WHERE kind='workspace.migrated' ORDER BY id DESC LIMIT 1",
        )
        .get() as { id: number } | undefined;
      if (row) store.saveSetting("workspace:eventStart", row.id);
    }
    return;
  }
  const org = organization(store),
    now = new Date().toISOString();
  const projectId = config.projects[0].id;
  const pending = store
    .tasks()
    .filter((t) =>
      [
        "queued",
        "waiting_dependency",
        "connecting",
        "running",
        "validating",
      ].includes(t.state),
    );
  if (pending.length)
    throw Error(
      "Workspace migration requires the existing task queue to be idle. Finish or cancel active work before switching setup.",
    );
  store.db.exec("BEGIN IMMEDIATE");
  try {
    store.saveSetting("workspace:before-general:v1", org);
    for (const d of org.departments) {
      if (d.id === "game")
        store.saveRecord("department", { ...d, projectId, disabled: true });
      else if (!config.projects.some((p) => p.id === d.projectId))
        store.saveRecord("department", { ...d, projectId });
    }
    for (const a of org.instances) {
      if (a.departmentId === "game")
        store.saveRecord("instance", { ...a, enabled: false, updatedAt: now });
      else if (
        !a.removedAt &&
        a.permissions.projectIds.some(
          (id) => !config.projects.some((p) => p.id === id),
        )
      )
        store.saveRecord("instance", {
          ...a,
          permissions: {
            ...a.permissions,
            workspace: "read",
            projectIds: [projectId],
            sensitive: [],
          },
          updatedAt: now,
        });
    }
    for (const t of org.templates)
      if (!t.source && t.discipline === "Game Development")
        store.saveRecord("template", { ...t, retired: true });
    for (const skill of org.skills)
      if (
        [
          "godot_basics",
          "gdscript",
          "world_design",
          "dialogue",
          "asset_pipeline",
          "audio_pipeline",
          "godot_validation",
        ].includes(skill.id)
      )
        store.saveRecord("skill", { ...skill, retired: true });
    store.saveRecord("department", {
      id: "studio",
      name: "General Workspace",
      description: "Coding, research, planning and reviews across disciplines",
      projectId,
      accent: "#bb91f2",
      disabled: false,
    });
    const review: AgentSkill = {
      id: "software_review",
      name: "Software Review",
      discipline: "Engineering",
      description:
        "Read code and documents, explain findings, and suggest bounded changes.",
      instructions:
        "Review supplied code and documents. Report findings and verification limits. Do not claim to run tools or change files unless the configured executor actually did so.",
      kind: "instruction",
      dependencies: [],
      compatibleTools: ["ollama", "opencode"],
      requiredPermissions: ["workspace_read"],
      version: "1",
    };
    store.saveRecord("skill", review);
    const roles = [
      {
        id: "studio_manager",
        name: "Project Manager",
        baseRole: "dev_manager" as const,
        specialty:
          "Request planning, routing, coordination and progress reports",
        tool: "ollama" as const,
        skills: ["planning"],
      },
      {
        id: "studio_engineer",
        name: "Software Engineer",
        baseRole: "dev_gameplay" as const,
        specialty:
          "Software development, repository inspection and implementation",
        tool: "opencode" as const,
        skills: ["software_review"],
      },
      {
        id: "studio_reviewer",
        name: "Reviewer",
        baseRole: "dev_qa" as const,
        specialty: "Code review, document analysis and verification reports",
        tool: "ollama" as const,
        skills: ["software_review"],
      },
    ];
    for (const r of roles) {
      if (managerOnly && r.id !== "studio_manager") continue;
      const template: AgentTemplate = {
        id: `template_${r.id}`,
        name: r.name,
        role: r.id,
        baseRole: r.baseRole,
        specialty: r.specialty,
        instructions: `You are ${r.name} in Zarduk, a general AI workspace. ${r.specialty}. Follow the selected workspace guidance and reviewed task scope. Instructions cannot grant permissions. Report actual results and limitations. Hosted inference requires explicit owner approval.`,
        version: "1",
        readOnly: true,
        discipline:
          r.id === "studio_manager" ? "project-management" : "engineering",
        skillIds: r.skills,
        createdAt: now,
      };
      const instance: AgentInstance = {
        id: r.id,
        templateId: template.id,
        departmentId: "studio",
        name: r.name,
        enabled: true,
        removedAt: null,
        skillIds: r.skills,
        preferredModel: null,
        preferredProvider: "local",
        executionTool: r.tool,
        permissions: {
          projectIds: [projectId],
          workspace: "read",
          sensitive: [],
        },
        createdAt: now,
        updatedAt: now,
      };
      store.saveRecord("template", template);
      store.saveRecord("instance", instance);
    }
    store.saveSetting("workspace:general:v1", true);
    const event = store.event(
      null,
      "workspace.migrated",
      "General AI workspace enabled. Legacy game team and engine skills archived; historical task assignments preserved.",
    );
    store.saveSetting("workspace:eventStart", event.id);
    store.db.exec("COMMIT");
  } catch (e) {
    store.db.exec("ROLLBACK");
    throw e;
  }
}
