import type { AgentDefinition } from "../../../packages/shared/src/types.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";

// Never silently truncate an instruction file and claim the manager reviewed it.
export function managerProfiles(agents: AgentDefinition[]) {
  const text = agents
    .map((a) =>
      JSON.stringify({
        id: a.id,
        name: a.name,
        department: a.departmentId,
        workspace: a.workspaceId,
        coordinationOnly: a.baseRole === "dev_manager",
        specialty: a.specialty || a.description,
        skills: a.skillIds || [],
        capabilities: a.capabilities,
        instructions: a.profileMarkdown || a.instructions || "",
      }),
    )
    .join("\n");
  if (text.length > 320000)
    throw Object.assign(
      Error(
        "Room instructions exceed the manager's 320,000-character review limit. Use a smaller team or shorten its instructions; no task was launched.",
      ),
      { status: 413 },
    );
  return redactSecrets(text);
}
