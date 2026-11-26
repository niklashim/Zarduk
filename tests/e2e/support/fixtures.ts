import { randomUUID } from "node:crypto";
import { expect, test as base, type APIRequestContext } from "@playwright/test";

// Shared setup for the browser suite. Every spec creates the rooms, agents and
// tasks it needs through the HTTP API and removes them afterwards, so the suite
// passes on a fresh install (one "General Workspace" room with only its Project
// Manager) as well as on a long-lived Studio with its own data.

/** Tests that need a running model or a connected provider account. */
export const live = /^(1|true|yes)$/i.test(process.env.E2E_LIVE || "");
export function requireLive() {
  base.skip(
    !live,
    "Needs a live model or connected provider; run with E2E_LIVE=1",
  );
}

/** A name nobody else uses, so reruns and parallel suites never collide. */
export const unique = (label: string) =>
  `${label} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export type Agent = {
  id: string;
  name: string;
  templateId: string;
  departmentId: string;
  permissions: Record<string, unknown>;
  executionTool: string;
  skillIds: string[];
};
export type Room = {
  id: string;
  name: string;
  projectId: string;
  executionAccess?: string;
};
export type Studio = {
  room: Room;
  members: Agent[];
  /** The General team's coordinator, developer and QA tester. */
  manager: Agent;
  developer: Agent;
  tester: Agent;
};

/** Create a studio through the same endpoint the "New studio" dialog uses. */
export async function createStudio(
  request: APIRequestContext,
  options: {
    name?: string;
    team?: "general" | "empty";
    extraAgents?: string[];
    projectId?: string;
  } = {},
): Promise<Studio> {
  const response = await request.post("/api/org/studios", {
    data: {
      requestId: randomUUID(),
      name: options.name || unique("E2E studio"),
      projectId: options.projectId || "workspace",
      team: options.team || "general",
      extraAgents: options.extraAgents || [],
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const { department, instances } = await response.json();
  const byTemplate = (key: string) =>
    instances.find((a: Agent) => a.templateId === `local_${key}_v1`);
  return {
    room: department,
    members: instances,
    manager: byTemplate("project_manager"),
    developer: byTemplate("developer"),
    tester: byTemplate("qa_tester"),
  };
}

/** Add one agent from a template to a room. */
export async function addAgent(
  request: APIRequestContext,
  roomId: string,
  templateId: string,
  name = unique("E2E agent"),
): Promise<Agent> {
  const response = await request.post("/api/org/instances", {
    data: { templateId, departmentId: roomId, name },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).instance;
}

const finished = ["completed", "failed", "cancelled", "interrupted"];

/**
 * Stop and hide every task in a room, archive its agents and disable it. Safe
 * to call after a failed assertion; it never touches other rooms.
 */
export async function removeRoom(request: APIRequestContext, roomId: string) {
  const state = await (await request.get("/api/state")).json();
  const tasks = state.tasks.filter(
    (t: { departmentId: string }) => t.departmentId === roomId,
  );
  for (const t of tasks)
    if (t.state === "awaiting_approval")
      await request.post(`/api/tasks/${t.id}/reject`, {
        data: { reject: true },
      });
    else if (!finished.includes(t.state))
      await request.post(`/api/tasks/${t.id}/cancel`, { data: {} });
  if (tasks.length)
    await request.post("/api/tasks/history/clear", {
      data: { taskIds: tasks.map((t: { id: string }) => t.id) },
    });
  for (const a of state.organization.instances.filter(
    (a: { departmentId: string; removedAt: string | null }) =>
      a.departmentId === roomId && !a.removedAt,
  ))
    await request.post(`/api/org/instances/${a.id}/remove`, { data: {} });
  await request.post(`/api/org/departments/${roomId}`, {
    data: { disabled: true },
  });
}

/** Queue a task for one agent. Cloud tasks wait for approval and never run. */
export async function proposeTask(
  request: APIRequestContext,
  room: Room,
  agent: Agent,
  title: string,
  prompt = "Read-only browser-test fixture; never execute.",
) {
  const response = await request.post("/api/org/tasks", {
    data: {
      projectId: room.projectId,
      departmentId: room.id,
      agentInstanceId: agent.id,
      title,
      prompt,
      provider: "cloud",
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

/** Select a room in the header. */
export async function selectRoom(
  page: import("@playwright/test").Page,
  roomId: string,
) {
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption(roomId);
}

export async function openPage(
  page: import("@playwright/test").Page,
  name: string,
) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
}

type Cleanup = {
  /** Create a studio that is removed (with its agents and tasks) at teardown. */
  studio: (options?: Parameters<typeof createStudio>[1]) => Promise<Studio>;
  /** Remove a room created another way (e.g. through the UI) at teardown. */
  room: (id: string) => void;
  /** Run any other undo step at teardown. */
  defer: (step: () => Promise<unknown>) => void;
};

/**
 * Fixtures run their teardown even after a test times out, so cleanup lives
 * here rather than in `finally` blocks.
 *
 * - `cleanup`: register rooms and undo steps to remove after the test.
 * - `studio`: a fresh studio with the General team (Project Manager,
 *   Developer, QA Tester).
 */
export const test = base.extend<{ cleanup: Cleanup; studio: Studio }>({
  cleanup: async ({ request }, use) => {
    const rooms: string[] = [];
    const steps: (() => Promise<unknown>)[] = [];
    await use({
      studio: async (options) => {
        const studio = await createStudio(request, options);
        rooms.push(studio.room.id);
        return studio;
      },
      room: (id) => void rooms.push(id),
      defer: (step) => void steps.push(step),
    });
    for (const step of steps.reverse()) await step().catch(() => undefined);
    for (const id of rooms) await removeRoom(request, id);
  },
  studio: async ({ cleanup }, use) => {
    await use(await cleanup.studio());
  },
});
export { expect };
