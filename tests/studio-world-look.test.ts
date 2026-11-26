import { expect, it } from "vitest";
import {
  agentKind,
  agentLook,
  officeLayout,
} from "../apps/web/src/studio-world-look.js";
import { themed } from "../apps/web/src/studio-world-paint.js";
import { epicStages, ownerWaits } from "../apps/web/src/studio-world-board.js";
import type { Task } from "../packages/shared/src/types.js";

it("gives every room member its own desk, growing the room past eight agents", () => {
  for (let count = 1; count <= 13; count++) {
    const agents = Array.from({ length: count }, (_, i) => ({
      id: `agent_${i}`,
      baseRole: i === 3 ? "dev_manager" : "dev_gameplay",
    }));
    const layout = officeLayout(agents);
    const spots = Object.values(layout.homes);
    expect(new Set(spots.map((p) => `${p.x}/${p.y}`)).size).toBe(count);
    for (const p of spots) {
      // Desk art spans x-64..x+90 and must stay on the office floor (44–778).
      expect(p.x - 64).toBeGreaterThanOrEqual(44);
      expect(p.x + 90).toBeLessThanOrEqual(778);
    }
    // Neighbouring desks never overlap their 130-unit name plates.
    const xs = [...new Set(spots.map((p) => p.x))].sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++)
      expect(xs[i] - xs[i - 1]).toBeGreaterThan(140);
    expect(layout.rows).toBe(Math.ceil(count / 4));
    expect(layout.extra).toBe(Math.max(0, layout.rows - 2) * 156);
    // Managers take the first desk.
    if (count > 3) expect(layout.homes.agent_3).toEqual({ x: 118, y: 398 });
  }
});

it("tells the compact local agents and the manager apart", () => {
  const local = [
    "Developer",
    "QA Tester",
    "Code Reviewer",
    "Frontend Developer",
    "DevOps Engineer",
    "Technical Writer",
    "UI Designer",
    "Security Reviewer",
  ].map((name, i) => ({
    id: `agent_local_${i}`,
    name,
    discipline: "local",
    baseRole: "dev_gameplay",
  }));
  const kinds = local.map(agentKind);
  expect(new Set(kinds).size).toBe(local.length);
  expect(
    agentKind({ id: "pm", name: "Project Manager", baseRole: "dev_manager" }),
  ).toBe("manager");
  const looks = local.map(agentLook);
  expect(new Set(looks.map((l) => l.accent)).size).toBe(local.length);
  expect(new Set(looks.map((l) => l.accessory)).size).toBeGreaterThan(5);
});

it("keeps same-category library agents visually distinct and stable", () => {
  const engineers = Array.from({ length: 8 }, (_, i) => ({
    id: `agent_eng_${i}`,
    name: `Engineer ${i}`,
    discipline: "engineering",
    baseRole: "dev_gameplay",
  }));
  const looks = engineers.map(agentLook);
  const signatures = looks.map(
    (l) => `${l.accent}|${l.hair}|${l.hairStyle}|${l.skin}`,
  );
  expect(new Set(signatures).size).toBe(engineers.length);
  expect(new Set(looks.map((l) => l.accent)).size).toBeGreaterThan(3);
  expect(agentLook(engineers[0])).toEqual(looks[0]);
});

it("themes art colours while reproducing the original hex without a theme", () => {
  expect(themed("#211b30")).toBe(
    "hsl(var(--nh, 257.1) calc(var(--nk, 1) * 28%) 14.7%)",
  );
  expect(themed("#8a69a6", true)).toMatch(/^hsl\(var\(--ah, /);
});

const task = (id: string, extra: Partial<Task>) =>
  ({
    id,
    title: id,
    state: "queued",
    provider: "local",
    updatedAt: "2026-01-01T00:00:00Z",
    changes: [],
    ...extra,
  }) as Task;

it("derives epic stage status and names what waits for the owner", () => {
  const epic = task("epic", {
    state: "draft",
    epic: {
      requestId: "r",
      phase: "working",
      outline: ["Plan", "Build", "Check"],
      activeTaskId: "build",
      managerCodex: false,
    },
  });
  const plan = task("plan", {
    epicId: "epic",
    epicStage: 0,
    state: "completed",
  });
  const build = task("build", {
    epicId: "epic",
    epicStage: 1,
    state: "awaiting_approval",
    approvalType: "review",
  });
  const all = [epic, plan, build];
  expect(epicStages(epic, all).map((s) => s.status)).toEqual([
    "done",
    "waiting",
    "todo",
  ]);
  const waits = ownerWaits([epic, build], all);
  expect(waits).toHaveLength(1);
  expect(waits[0].task.id).toBe("build");
  expect(waits[0].epic?.id).toBe("epic");
  expect(waits[0].reason).toContain("Stage 2 · Build");
  const review = task("epic2", {
    state: "draft",
    epic: { ...epic.epic!, phase: "awaiting_owner" },
  });
  expect(ownerWaits([review], [review])[0].reason).toMatch(/approve and close/);
});
