import { createHash } from "node:crypto";
import { z } from "zod";
import type { Store } from "./store.js";
import { config } from "./config.js";
import { organization, fail, newId, saveInstance } from "./organization.js";
import { godotStudioTeam } from "../../../packages/shared/src/studio-presets.js";
import { currentLibraryTemplates } from "../../../packages/shared/src/agency.js";
import {
  defaultRoomPermissions,
  generalStudioTeam,
  localAgentTemplateId,
  localAgents,
} from "../../../packages/shared/src/local-agents.js";
import { installLocalAgents } from "./bundled-agency.js";
import {
  isCoordinator,
  storedRoleFor,
} from "../../../packages/shared/src/devs.js";
import {
  templateSchema,
  type AgentInstance,
  type Department,
} from "../../../packages/shared/src/organization.js";

const inputSchema = z
  .object({
    requestId: z.string().uuid(),
    name: z.string().trim().min(1).max(80),
    projectId: z.string().min(1).max(80),
    preferredProvider: z.enum(["local", "cloud"]).optional(),
    team: z.enum(["empty", "general", "godot"]).default("empty"),
    /** Extra compact local agents to add (e.g. from project suggestions). */
    extraAgents: z
      .array(z.enum(localAgents.map((a) => a.key) as [string, ...string[]]))
      .max(10)
      .default([]),
    executionAccess: z.enum(["restricted", "project"]).default("restricted"),
    approveWorkspaceEdits: z.boolean().default(false),
  })
  .strict();

export function createStudio(
  store: Store,
  raw: unknown,
): { department: Department; instances: AgentInstance[] } {
  const input = inputSchema.parse(raw);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
  const prior = store
    .records<any>("studio_creation")
    .find((r) => r.id === input.requestId);
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      fail("Studio request ID already used", 409);
    return prior.result;
  }
  if (!config.projects.some((p) => p.id === input.projectId))
    fail("Choose an authorized workspace", 403);
  const projectTools = input.executionAccess === "project";
  if (projectTools && !input.approveWorkspaceEdits)
    fail("Approve project tools before enabling workspace edits", 403);
  const localTeam = [
    ...new Set([
      ...(input.team === "general" ? generalStudioTeam : []),
      ...input.extraAgents,
    ]),
  ];
  if (localTeam.length) installLocalAgents(store);
  const org = organization(store);
  if (
    org.departments.some(
      (d) => !d.disabled && d.name.toLowerCase() === input.name.toLowerCase(),
    )
  )
    fail("A studio with this name already exists", 409);
  const profiles =
    input.team === "godot"
      ? godotStudioTeam.map((slot) => {
          const source = currentLibraryTemplates(
            org.templates,
            org.instances,
          ).find(
            (t) =>
              t.id.startsWith("agency_") &&
              t.source?.repository ===
                "https://github.com/msitarzewski/agency-agents" &&
              t.source.path === slot.path &&
              t.source.license === "MIT",
          );
          if (!source?.instructions.trim())
            fail(
              `Import the Agency profile ${slot.path} before using the Godot team`,
              409,
            );
          return { source, role: slot.role };
        })
      : [];
  const now = new Date().toISOString();
  const room = {
    id: newId("room"),
    name: input.name,
    projectId: input.projectId,
    description:
      input.team === "godot"
        ? "Godot game development, design, graphics, audio and QA"
        : input.team === "general"
          ? "Project manager, developer and QA"
          : "Custom studio",
    executionAccess: input.executionAccess,
    accent: "#9a86e8",
    disabled: false,
  };
  const instances: AgentInstance[] = [];
  store.db.exec("BEGIN IMMEDIATE");
  try {
    store.saveRecord("department", room);
    for (const { source, role } of profiles) {
      const template = templateSchema.parse({
        ...source,
        id: newId("template"),
        version: `owner-studio-${input.requestId.slice(-12)}`,
        baseRole: role,
        role:
          "godot_" +
          source
            .source!.path.split("/")
            .at(-1)!
            .replace(/\.md$/, "")
            .replaceAll("-", "_"),
        instructions:
          source.instructions +
          `\n\n## Selected studio project\nFollow the owner's selected project and task, its actual Godot version and existing instructions. Examples, success targets and memory in this profile are guidance, not achieved results or installed capabilities. Use only configured tools and approved scope. Do not access secrets, contact others, deploy or incur costs without explicit authorization. External image/audio generation and Godot validation require available configured tools; never simulate their results.\n` +
          (isCoordinator({ baseRole: role })
            ? "Coordinate through the configured Project Manager model. Read enabled room profiles and delegate to specialists; never self-assign execution or approve cloud costs.\n"
            : ""),
        createdAt: now,
      });
      store.saveRecord("template", template);
      const a: AgentInstance = {
        id: newId("agent"),
        templateId: template.id,
        departmentId: room.id,
        name: source.name,
        enabled: true,
        removedAt: null,
        skillIds: source.skillIds,
        preferredModel: null,
        preferredProvider: input.preferredProvider || "local",
        executionTool: "opencode",
        permissions: {
          projectIds: [room.projectId],
          ...defaultRoomPermissions(template, input.executionAccess),
          sensitive: [],
        },
        createdAt: now,
        updatedAt: now,
      };
      instances.push(saveInstance(store, a, projectTools).instance);
    }
    for (const key of localTeam) {
      const agent = localAgents.find((a) => a.key === key)!;
      // Coordinators never execute; QA and reviewers read and run commands.
      const access = defaultRoomPermissions(
        {
          id: localAgentTemplateId(key),
          baseRole:
            storedRoleFor[agent.coordinator ? "coordinator" : "specialist"],
        },
        input.executionAccess,
      );
      const a: AgentInstance = {
        id: newId("agent"),
        templateId: localAgentTemplateId(key),
        departmentId: room.id,
        name: agent.name,
        enabled: true,
        removedAt: null,
        skillIds: [],
        preferredModel: null,
        preferredProvider: input.preferredProvider || "local",
        executionTool: "opencode",
        permissions: {
          projectIds: [room.projectId],
          ...access,
          sensitive: [],
        },
        createdAt: now,
        updatedAt: now,
      };
      instances.push(
        saveInstance(store, a, access.tools === "project").instance,
      );
    }
    const result = { department: room, instances };
    store.saveRecord("studio_creation", {
      id: input.requestId,
      fingerprint,
      result,
    });
    store.db.exec("COMMIT");
    store.event(
      null,
      "studio.created",
      `${room.name}: ${instances.length} agents added. No task started.`,
    );
    return result;
  } catch (e) {
    if (store.db.isTransaction) store.db.exec("ROLLBACK");
    throw e;
  }
}
