import { seedOrganization } from "../../apps/server/src/organization.js";
import { migrateGeneralWorkspace } from "../../apps/server/src/workspace-migration.js";
import type { Store } from "../../apps/server/src/store.js";
import type { AgentInstance } from "../../packages/shared/src/organization.js";

// Integration scenarios exercise existing, owner-configured multi-agent studios.
export function configureTestTeam(store: Store) {
  seedOrganization(store);
  migrateGeneralWorkspace(store);
  for (const agent of store.records<AgentInstance>("instance")) {
    if (
      ["studio_engineer", "studio_reviewer", "infra_devops"].includes(agent.id)
    )
      store.saveRecord("instance", {
        ...agent,
        permissions: { ...agent.permissions, tools: "restricted" },
        updatedAt: new Date(Date.parse(agent.createdAt) + 1000).toISOString(),
      });
  }
}
