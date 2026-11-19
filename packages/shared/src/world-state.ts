import { canonicalDev, type DevId } from "./devs.js";
import type { Task, TaskState } from "./types.js";
export const desks: Record<DevId, { x: number; y: number }> = {
  dev_manager: { x: 566, y: 554 },
  dev_gameplay: { x: 194, y: 390 },
  dev_world: { x: 398, y: 390 },
  dev_character: { x: 602, y: 390 },
  dev_qa: { x: 190, y: 554 },
  dev_art: { x: 375, y: 554 },
  dev_audio: { x: 684, y: 486 },
};
export const serverStations = {
  ollama: { x: 946, y: 412 },
  opencode: { x: 1146, y: 412 },
};
// Three clickable waiting places fit beside the shared terminal. Additional
// agents wait at their own desks instead of stacking sprites on one another.
export function cloudApprovalTargets(
  agentIds: string[],
  homes: Record<string, { x: number; y: number }>,
) {
  return Object.fromEntries(
    [...agentIds]
      .sort()
      .map((id, index) => [
        id,
        index < 3 ? { x: 900 + index * 155, y: 622 } : homes[id],
      ]),
  );
}
export function officeHomes(agents: { id: string; baseRole?: string }[]) {
  const result: Record<string, { x: number; y: number }> = {};
  const occupied = new Set<string>();
  for (const a of agents.filter((a) => !a.id.startsWith("agent_"))) {
    const home = desks[canonicalDev(a.baseRole || a.id)];
    result[a.id] = home;
    occupied.add(`${home.x}/${home.y}`);
  }
  const available = Object.values(desks).filter(
    (p) => !occupied.has(`${p.x}/${p.y}`),
  );
  let extra = 0;
  for (const a of agents.filter((a) => a.id.startsWith("agent_"))) {
    const overflow = {
      x: 130 + (extra % 4) * 170,
      y: 622 + Math.floor(extra / 4) * 85,
    };
    result[a.id] = available.shift() || overflow;
    if (result[a.id] === overflow) extra++;
  }
  return result;
}
export function devActivity(devId: DevId, tasks: Task[], now = Date.now()) {
  const own = tasks.filter((t) => canonicalDev(t.agentId) === devId);
  const order: TaskState[] = [
    "connecting",
    "running",
    "validating",
    "awaiting_approval",
    "queued",
    "waiting_dependency",
    "failed",
    "interrupted",
    "draft",
    "completed",
    "cancelled",
    "blocked",
  ];
  const rank = (t: Task) =>
    ["completed", "failed", "cancelled", "interrupted"].includes(t.state)
      ? 100
      : order.indexOf(t.state);
  const task = [...own].sort(
    (a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt),
  )[0];
  const qa =
    devId === "dev_qa"
      ? tasks.find((t) => t.state === "validating")
      : undefined;
  const current = qa || task;
  let state: string = current?.state || "idle";
  if (
    current &&
    ["completed", "cancelled"].includes(current.state) &&
    now - Date.parse(current.finishedAt || current.updatedAt) > 6000
  )
    state = "idle";
  return { task: current, state, assisting: !!qa && qa.agentId !== "dev_qa" };
}
export function characterTarget(devId: DevId, task?: Task, state = "idle") {
  const home = desks[devId];
  if (state === "awaiting_approval" && task?.provider === "cloud")
    return { x: 1160 + (devId === "dev_world" ? 20 : 0), y: 603 };
  if (state === "validating")
    return devId === "dev_qa" ? home : { x: 245, y: 487 };
  if (["connecting", "running"].includes(state) && task) {
    if (task.executionTool === "godot") return { x: 245, y: 487 };
    return task.executionTool === "ollama"
      ? serverStations.ollama
      : serverStations.opencode;
  }
  return home;
}
