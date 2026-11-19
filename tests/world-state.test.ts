import { expect, it } from "vitest";
import {
  characterTarget,
  desks,
  devActivity,
  officeHomes,
  cloudApprovalTargets,
} from "../packages/shared/src/world-state.js";
import type { Task } from "../packages/shared/src/types.js";
it("keeps cloud approval sprites independently clickable, with overflow waiting at desks", () => {
  const agents = Array.from({ length: 6 }, (_, i) => ({ id: `agent_${i}` }));
  const homes = officeHomes(agents);
  const places = cloudApprovalTargets(
    agents.map((a) => a.id),
    homes,
  );
  expect(new Set(Object.values(places).map((p) => `${p.x}/${p.y}`)).size).toBe(
    6,
  );
  expect(places.agent_1.x - places.agent_0.x).toBeGreaterThan(136);
  expect(places.agent_2.x - places.agent_1.x).toBeGreaterThan(136);
  expect(places.agent_3).toEqual(homes.agent_3);
  expect(
    cloudApprovalTargets(agents.map((a) => a.id).reverse(), homes),
  ).toEqual(places);
});
it("gives a nine-agent imported team separate office positions while retaining existing desks", () => {
  const agents = Array.from({ length: 9 }, (_, i) => ({
    id: `agent_${i}`,
    baseRole: "dev_gameplay",
  }));
  const homes = officeHomes(agents);
  expect(new Set(Object.values(homes).map((p) => `${p.x}/${p.y}`)).size).toBe(
    9,
  );
  expect(Math.abs(homes.agent_8.x - homes.agent_7.x)).toBeGreaterThanOrEqual(
    150,
  );
  expect(
    officeHomes([{ id: "studio_manager", baseRole: "dev_manager" }])
      .studio_manager,
  ).toEqual(desks.dev_manager);
});
const task = (state: Task["state"], extra: Partial<Task> = {}) =>
  ({
    id: "test",
    agentId: "dev_world",
    state,
    provider: "local",
    executionTool: "opencode",
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    ...extra,
  }) as Task;
it("moves only real connecting/running tasks to their configured execution station", () => {
  expect(characterTarget("dev_world", undefined, "idle")).toEqual(
    desks.dev_world,
  );
  expect(
    characterTarget(
      "dev_world",
      task("waiting_dependency"),
      "waiting_dependency",
    ),
  ).toEqual(desks.dev_world);
  expect(
    characterTarget("dev_world", task("connecting"), "connecting"),
  ).toEqual({ x: 1146, y: 412 });
  expect(
    characterTarget(
      "dev_world",
      task("running", { provider: "cloud" }),
      "running",
    ),
  ).toEqual({ x: 1146, y: 412 });
  expect(
    characterTarget(
      "dev_manager",
      task("running", { executionTool: "ollama" }),
      "running",
    ),
  ).toEqual({ x: 946, y: 412 });
  expect(
    characterTarget("dev_world", task("validating"), "validating"),
  ).toEqual({ x: 245, y: 487 });
  expect(characterTarget("dev_world", task("cancelled"), "cancelled")).toEqual(
    desks.dev_world,
  );
});
it("keeps cloud approval separate from running and does not replay old success animations", () => {
  const pending = task("awaiting_approval", { provider: "cloud" });
  expect(devActivity("dev_world", [pending]).state).toBe("awaiting_approval");
  const done = task("completed", {
    finishedAt: "2020-01-01T00:00:00Z",
    updatedAt: "2020-01-01T00:00:00Z",
  });
  expect(devActivity("dev_world", [done]).state).toBe("idle");
  expect(
    devActivity("dev_world", [
      task("failed", { updatedAt: "2020-01-01" }),
      task("completed", { finishedAt: new Date().toISOString() }),
    ]).state,
  ).toBe("completed");
});
