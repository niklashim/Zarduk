import type { AgentTemplate } from "./organization.js";
import {
  compactByDiscipline,
  fitForTokens,
  localAgentTemplateId,
  localAgents,
} from "./local-agents.js";

export type SwapDirection = "local" | "cloud";

const tokensOf = (t: AgentTemplate) =>
  (t as AgentTemplate & { instructionTokens?: number }).instructionTokens ??
  Math.ceil(t.instructions.length / 4);

/**
 * The profile an agent should switch to when its room moves to local models
 * (a large library profile → its compact local edition) or to cloud models
 * (a compact local edition → its full library profile). Returns undefined
 * when the current profile already suits the direction or has no match.
 * Coordinators only ever swap with coordinators.
 */
export function swapTarget(
  current: AgentTemplate,
  direction: SwapDirection,
  templates: AgentTemplate[],
): AgentTemplate | undefined {
  const coordinator = current.baseRole === "dev_manager";
  const byId = (id: string) => templates.find((t) => t.id === id && !t.retired);
  if (direction === "local") {
    if (current.discipline === "local") return undefined;
    if (fitForTokens(tokensOf(current)).fit !== "large") return undefined;
    const twin = localAgents.find(
      (a) => a.counterpart && a.counterpart === current.source?.path,
    );
    const key = coordinator
      ? "project_manager"
      : (twin?.key ?? compactByDiscipline[current.discipline]);
    const target = key ? byId(localAgentTemplateId(key)) : undefined;
    return target && (target.baseRole === "dev_manager") === coordinator
      ? target
      : undefined;
  }
  if (current.discipline !== "local") return undefined;
  const path = localAgents.find(
    (a) => localAgentTemplateId(a.key) === current.id,
  )?.counterpart;
  if (!path) return undefined;
  // The newest non-retired library template for that profile.
  return templates
    .filter(
      (t) =>
        !t.retired &&
        t.id.startsWith("agency_") &&
        t.source?.path === path &&
        (t.baseRole === "dev_manager") === coordinator,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}
