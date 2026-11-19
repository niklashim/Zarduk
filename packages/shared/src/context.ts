export const departmentOf = (value: { departmentId?: string }) =>
  value.departmentId || "game";
export const ownsManagerActivity = (
  instanceId: string,
  activity?: string | null,
) =>
  !!activity &&
  /planning|routing|preparation|manager chat/i.test(activity) &&
  activity.endsWith(`/${instanceId}`);
export const instanceOf = (value: {
  agentInstanceId?: string;
  agentId?: string;
}) => value.agentInstanceId || value.agentId;
import type { AgentInstance, AgentSkill } from "./organization.js";
export function skillIssues(
  instance: AgentInstance,
  skills: AgentSkill[],
  skillIds = instance.skillIds,
) {
  const issues: string[] = [];
  for (const id of skillIds) {
    const s = skills.find((s) => s.id === id);
    if (!s) {
      issues.push(`Unknown skill ${id}`);
      continue;
    }
    if (s.retired) {
      issues.push(`${s.name} belongs to the archived game setup`);
      continue;
    }
    for (const d of s.dependencies)
      if (!skillIds.includes(d)) issues.push(`${s.name} requires ${d}`);
    // A pure read-only instruction skill transfers to the Codex analysis adapter.
    // Integration skills and any additional permission remain explicitly gated.
    const portableReadOnly =
      instance.executionTool === "codex" &&
      s.kind === "instruction" &&
      s.requiredPermissions.every((p) => p === "workspace_read");
    if (
      !portableReadOnly &&
      !s.compatibleTools.includes(instance.executionTool)
    )
      issues.push(`${s.name} requires tool ${s.compatibleTools.join(" or ")}`);
    if (
      s.requiredPermissions.includes("workspace_edit") &&
      instance.permissions.workspace !== "edit"
    )
      issues.push(`${s.name} requires explicit workspace edit permission`);
    for (const p of s.requiredPermissions.filter(
      (p) => !["workspace_read", "workspace_edit"].includes(p),
    ))
      issues.push(
        `${s.name}: ${p} is unavailable; assigning instructions cannot authorize sensitive tools`,
      );
    if (
      s.kind === "integration" &&
      !["godot", "ollama", "opencode"].includes(s.integration || "")
    )
      issues.push(`${s.name}: no configured executable integration`);
  }
  return [...new Set(issues)];
}
