import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  agentKind,
  agentLook,
  officeLayout,
  roomLooks,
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
  // light-dark(day, night): the dark themes get the night value unchanged.
  expect(themed("#211b30")).toBe(
    "light-dark(hsl(var(--nh, 257.1) 28% 30.9%), hsl(var(--nh, 257.1) calc(var(--nk, 1) * 28%) 14.7%))",
  );
  expect(themed("#8a69a6", true)).toMatch(/^light-dark\(hsl\(var\(--ah, /);
  expect(themed("#25294c", false, "#a9dcf6")).toMatch(
    /^light-dark\(#a9dcf6, hsl\(/,
  );
});

it("dresses same-kind agents in one room differently, stably", () => {
  const room = Array.from({ length: 6 }, (_, i) => ({
    id: `agent_dev_${(i * 7919) % 97}`,
    name: "Developer",
    discipline: "engineering",
    baseRole: "dev_gameplay",
  }));
  const looks = roomLooks(room);
  const all = [...looks.values()];
  expect(all.every((l) => l.kind === "engineering")).toBe(true);
  // Outfit colour and trousers alone tell every pair apart.
  expect(new Set(all.map((l) => l.accent)).size).toBe(room.length);
  expect(new Set(all.map((l) => `${l.accent}|${l.pants}`)).size).toBe(
    room.length,
  );
  // Same result whatever order the room lists them in.
  const again = roomLooks([...room].reverse());
  for (const a of room) expect(again.get(a.id)).toEqual(looks.get(a.id));
  // A kind that appears once keeps its own id-based look.
  const solo = { id: "agent_qa", name: "QA Tester", baseRole: "dev_gameplay" };
  expect(roomLooks([solo, ...room]).get("agent_qa")).toEqual(agentLook(solo));
});

it("gives every stylesheet colour a light twin and keeps the dark value", () => {
  for (const file of ["style.css", "organization.css", "studio-world.css"]) {
    const css = readFileSync(`apps/web/src/${file}`, "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    // Strip every light-dark(...) pair; no themed or hex colour may remain
    // outside one, except plain white text and highlights.
    let rest = "";
    for (let i = 0; i < css.length; i++) {
      if (!css.startsWith("light-dark(", i)) {
        rest += css[i];
        continue;
      }
      let depth = 0;
      do {
        if (css[i] === "(") depth++;
        if (css[i] === ")") depth--;
        i++;
      } while (depth > 0 || css[i - 1] !== ")");
      i--;
    }
    expect(rest).not.toMatch(/hsl\(var\(--[na]h/);
    const hexes = rest.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    expect(hexes.filter((h) => !/^#fff(fff)?([0-9a-f]{2})?$/i.test(h))).toEqual(
      [],
    );
  }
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
