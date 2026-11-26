import catalog from "../catalog/agency.json" with { type: "json" };
import type { AgentTemplate } from "../../../packages/shared/src/organization.js";
import { terminal } from "../../../packages/shared/src/types.js";
import { config } from "./config.js";
import { organization } from "./organization.js";
import {
  isCoordinator,
  storedRoleFor,
} from "../../../packages/shared/src/devs.js";
import type { Store } from "./store.js";
import {
  LOCAL_AGENT_VERSION,
  TINY_AGENT_VERSION,
  localAgentTemplateId,
  localAgents,
  tinyAgents,
} from "../../../packages/shared/src/local-agents.js";

/** Compact and tiny local-edition templates; added once, never rewritten in place. */
export function installLocalAgents(store: Store) {
  const existing = new Set(organization(store).templates.map((t) => t.id));
  const tiers = [
    { agents: localAgents, discipline: "local", version: LOCAL_AGENT_VERSION },
    { agents: tinyAgents, discipline: "tiny", version: TINY_AGENT_VERSION },
  ];
  const missing = tiers.flatMap((tier) =>
    tier.agents
      .filter((a) => !existing.has(localAgentTemplateId(a.key)))
      .map((a) => ({ ...tier, a })),
  );
  if (!missing.length) return;
  store.transaction(() => {
    for (const { a, discipline, version } of missing)
      store.saveRecord("template", {
        id: localAgentTemplateId(a.key),
        name: a.name,
        // Keys are unique across tiers (tiny ones start with `tiny_`).
        role:
          a.coordinator && discipline === "local"
            ? "local_manager"
            : "local_" + a.key,
        baseRole: storedRoleFor[a.coordinator ? "coordinator" : "specialist"],
        specialty: a.specialty,
        instructions: a.instructions,
        version,
        readOnly: true,
        discipline,
        skillIds: [],
        createdAt: "2026-11-26T00:00:00.000Z",
      } satisfies AgentTemplate);
  });
}

const managerPath = "project-management/project-manager-senior.md";
const starterIds = new Set([
  "studio_engineer",
  "studio_reviewer",
  "infra_manager",
  "infra_devops",
  "infra_network",
  "infra_security",
  "infra_sre",
  "infra_platform",
  "infra_architect",
]);

export function installAgencyLibrary(store: Store) {
  installLocalAgents(store);
  const needsRoster =
    !config.legacyGodot && !store.setting("workspace:agency-roster:v1", false);
  if (!needsRoster && store.setting("agency:bundled", "") === catalog.revision)
    return;
  store.transaction(() => {
    const org = organization(store);
    const existing = new Map(org.templates.map((t) => [t.id, t]));
    let manager: AgentTemplate | undefined;
    for (const profile of catalog.profiles) {
      const { path, sha256, ...body } = profile;
      const coordinator = path === managerPath;
      const template: AgentTemplate = {
        ...body,
        baseRole: storedRoleFor[coordinator ? "coordinator" : "specialist"],
        role: coordinator
          ? "studio_manager"
          : "profile_" + profile.id.slice(7, 27),
        version: catalog.revision + ":" + sha256.slice(0, 12),
        discipline: path.split("/")[0],
        skillIds: [],
        readOnly: true,
        createdAt: catalog.createdAt,
        source: {
          path,
          sha256,
          repository: "https://github.com/msitarzewski/agency-agents",
          license: "MIT",
          licenseText: catalog.licenseText,
          revision: catalog.revision,
        },
      };
      const previous = existing.get(template.id);
      if (!previous) store.saveRecord("template", template);
      if (coordinator) {
        // Earlier imports treated every profile as a specialist. Keep those bindings immutable.
        manager =
          previous && !isCoordinator(previous)
            ? { ...template, id: "coordinator_" + template.id, retired: true }
            : previous || template;
      }
    }
    if (!manager) throw Error("Bundled project manager is missing");
    if (needsRoster) {
      store.saveRecord("template", manager);
      const now = new Date().toISOString();
      const active = store.tasks().filter((t) => !terminal.has(t.state));
      const infra = org.departments.find((d) => d.id === "infra");
      const modifiedInfra =
        infra &&
        (infra.name !== "DevOps & Infrastructure" ||
          infra.executionAccess ||
          org.instances.some(
            (a) =>
              a.departmentId === "infra" &&
              !a.removedAt &&
              (!starterIds.has(a.id) ||
                a.templateId !== "template_" + a.id ||
                a.createdAt !== a.updatedAt),
          ) ||
          active.some((t) => t.departmentId === "infra"));
      for (const a of org.instances) {
        if (
          a.removedAt ||
          a.createdAt !== a.updatedAt ||
          a.templateId !== "template_" + a.id ||
          active.some((t) => (t.agentInstanceId || t.agentId) === a.id)
        )
          continue;
        if (a.id === "studio_manager")
          store.saveRecord("instance", {
            ...a,
            templateId: manager.id,
            updatedAt: now,
          });
        else if (
          starterIds.has(a.id) &&
          !(a.departmentId === "infra" && modifiedInfra)
        )
          store.saveRecord("instance", {
            ...a,
            enabled: false,
            removedAt: now,
            updatedAt: now,
          });
      }
      if (infra && !modifiedInfra)
        store.saveRecord("department", { ...infra, disabled: true });
      store.saveSetting("workspace:agency-roster:v1", true);
      for (const t of org.templates)
        if (
          !t.source &&
          (starterIds.has(t.role) || t.id === "template_studio_manager") &&
          t.id === "template_" + t.role
        )
          store.saveRecord("template", { ...t, retired: true });
    }
    store.saveSetting("agency:bundled", catalog.revision);
  });
}
