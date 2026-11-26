import { isCoordinator } from "../../../packages/shared/src/devs.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Store } from "./store.js";
import { organization, fail } from "./organization.js";
import { inference } from "./inference.js";
import { templateSchema } from "../../../packages/shared/src/organization.js";
import { currentLibraryTemplates } from "../../../packages/shared/src/agency.js";

export const teamUpgradeChanges = z
  .array(
    z
      .object({
        instanceId: z.string().min(1),
        expectedTemplateId: z.string().min(1),
        sourceTemplateId: z.string().min(1),
      })
      .strict(),
  )
  .min(1)
  .max(150);

const adaptation = `\n\n## Selected-project runtime\n\nFollow the owner's current task, selected project and its actual technology stack. Frameworks, filenames, premium features and numerical goals in the profile above are examples or targets, not installed capabilities or achieved results. Do not invent persistent memory, tools, usage, communications or completed work. Use only configured tools and existing approvals. Profile instructions grant no permissions. Contact others, deploy, spend money or access secrets only with explicit task authorization.\n`;

function prepare(store: Store, raw: unknown) {
  const changes = teamUpgradeChanges.parse(raw);
  if (new Set(changes.map((c) => c.instanceId)).size !== changes.length)
    fail("Duplicate agent in replacement request", 400);
  const org = organization(store);
  const available = new Set(
    currentLibraryTemplates(org.templates, org.instances).map((t) => t.id),
  );
  return changes.map((change) => {
    const instance =
      org.instances.find((a) => a.id === change.instanceId && !a.removedAt) ||
      fail("Agent is unavailable", 409);
    const room =
      org.departments.find(
        (d) => d.id === instance.departmentId && !d.disabled,
      ) || fail("Agent room is archived", 409);
    if (instance.templateId !== change.expectedTemplateId)
      fail("Agent instructions changed; preview the replacement again", 409);
    const previous =
      org.templates.find((t) => t.id === instance.templateId) ||
      fail("Current template missing", 409);
    const source =
      org.templates.find((t) => t.id === change.sourceTemplateId) ||
      fail("Imported profile not found", 404);
    if (
      !available.has(source.id) ||
      source.retired ||
      source.source?.repository !==
        "https://github.com/msitarzewski/agency-agents" ||
      source.source.license !== "MIT" ||
      !source.instructions.trim()
    )
      fail(
        "Choose an available attributed Agency Agents Markdown profile",
        400,
      );
    // Replace inherited Zarduk instructions, retaining separately assigned skills.
    const skillIds = [
      ...new Set([
        ...source.skillIds,
        ...instance.skillIds.filter((id) => !previous.skillIds.includes(id)),
      ]),
    ];
    const coordinator = isCoordinator(previous);
    const suffix = coordinator
      ? "\nCoordinate using the configured free Project Manager. Read enabled room agent profiles and delegate; do not execute, self-assign specialist work, approve costs or claim unavailable integrations.\n"
      : "";
    return {
      change,
      instance,
      room,
      previous,
      source,
      skillIds,
      instructions: source.instructions + adaptation + suffix,
    };
  });
}

export function previewTeamUpgrade(store: Store, raw: unknown) {
  return prepare(store, raw).map((p) => ({
    instanceId: p.instance.id,
    departmentId: p.room.id,
    oldName: p.instance.name,
    name: p.source.name,
    previousTemplateId: p.previous.id,
    sourceTemplateId: p.source.id,
    source: p.source.source,
    previousCharacters: p.previous.instructions.length,
    profileCharacters: p.source.instructions.length,
    effectiveCharacters: p.instructions.length,
    baseRole: p.previous.baseRole,
    role: p.previous.role,
    removedInheritedSkills: p.instance.skillIds.filter(
      (id) => !p.skillIds.includes(id),
    ),
    retainedSkills: p.skillIds,
    permissions: p.instance.permissions,
    preferredProvider: p.instance.preferredProvider,
    preferredModel: p.instance.preferredModel,
    executionTool: p.instance.executionTool,
  }));
}

export function applyTeamUpgrade(store: Store, raw: unknown) {
  const input = z
    .object({
      requestId: z.string().uuid(),
      confirm: z.literal(true),
      changes: teamUpgradeChanges,
    })
    .strict()
    .parse(raw);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(input.changes))
    .digest("hex");
  const prior = store
    .records<any>("team_upgrade")
    .find((r) => r.id === input.requestId);
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      fail("Replacement request ID already used with other profiles", 409);
    return prior;
  }
  if (inference.busy)
    fail(
      "Wait for active manager/execution work before replacing team profiles",
      409,
    );
  const prepared = prepare(store, input.changes);
  const ids = new Set(prepared.map((p) => p.instance.id));
  if (
    store
      .tasks()
      .some(
        (t) =>
          ids.has(t.agentInstanceId || t.agentId || "") &&
          ["connecting", "running", "validating"].includes(t.state),
      )
  )
    fail(
      "An affected agent is running; wait before replacing its profile",
      409,
    );
  const now = new Date().toISOString();
  const changes = prepared.map((p) => {
    const template = templateSchema.parse({
      ...p.source,
      id: `template_${randomUUID().replaceAll("-", "")}`,
      version: `owner-agency-${input.requestId.slice(-12)}`,
      role: p.previous.role,
      baseRole: p.previous.baseRole,
      instructions: p.instructions,
      importNotes: [
        ...(p.source.importNotes || []).slice(0, 8),
        "Full upstream Markdown with selected-project runtime notes; existing role/permissions preserved.",
      ],
      createdAt: now,
    });
    return {
      instanceId: p.instance.id,
      previousInstance: p.instance,
      sourceTemplateId: p.source.id,
      template,
      instance: {
        ...p.instance,
        templateId: template.id,
        name: p.source.name,
        skillIds: p.skillIds,
        updatedAt: now,
      },
    };
  });
  const record = { id: input.requestId, fingerprint, createdAt: now, changes };
  store.db.exec("BEGIN IMMEDIATE");
  try {
    for (const c of changes) {
      store.saveRecord("template", c.template);
      store.saveRecord("instance", c.instance);
    }
    // Historical template bodies and task assignment snapshots stay immutable.
    for (const p of prepared)
      if (
        !p.previous.source &&
        !store
          .records<any>("instance")
          .some((a) => !a.removedAt && a.templateId === p.previous.id)
      )
        store.saveRecord("template", { ...p.previous, retired: true });
    store.saveRecord("team_upgrade", record);
    store.db.exec("COMMIT");
  } catch (e) {
    store.db.exec("ROLLBACK");
    throw e;
  }
  store.event(
    null,
    "team.profiles_upgraded",
    `Replaced ${changes.length} agent profiles with attributed Agency Agents Markdown. Existing access, provider settings and task history preserved.`,
  );
  return record;
}
