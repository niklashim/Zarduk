import { expect, test } from "@playwright/test";
import type { Task } from "../../packages/shared/src/types.js";

test("an epic board opens subtasks with comments and logs and closes only after owner approval", async ({
  page,
  request,
}) => {
  const snapshot = await (await request.get("/api/state")).json();
  const standaloneTasks = snapshot.tasks.filter(
    (task: Task) => !task.epic && !task.epicId,
  );
  const room = snapshot.organization.departments.find(
    (d: { id: string }) => d.id === "studio",
  );
  const title = "Create shaders for the boss level";
  const now = new Date().toISOString();
  const base: Omit<Task, "id" | "title" | "prompt" | "state"> = {
    projectId: room.projectId,
    departmentId: room.id,
    provider: "local",
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    error: null,
    changeError: null,
    changes: [],
    checkpoint: false,
    risk: "low",
    dependencies: [],
    priority: 50,
    validateAfter: false,
    sessionId: null,
    pid: null,
    model: "Project Manager",
  };
  let epic: Task | undefined;
  const shader = {
    ...base,
    id: "shader_fixture",
    title: "Build shader",
    prompt: "Implement boss shader.",
    state: "completed",
    model: "Ollama",
    startedAt: now,
    finishedAt: now,
    exitCode: 0,
    epicId: "boss_epic_fixture",
    epicStage: 0,
    assignment: { instanceName: "Shader Artist" },
    result: "Implemented the shield pulse and tested its material parameters.",
    changes: [{ kind: "added", path: "boss/shield.gdshader" }],
  } as Task;
  const qa = {
    ...base,
    id: "qa_fixture",
    title: "Check shader",
    prompt: "Verify the shader on the boss level.",
    state: "awaiting_approval",
    model: "Ollama",
    epicId: "boss_epic_fixture",
    epicStage: 1,
    assignment: { instanceName: "QA Agent", readOnly: true },
    approvalType: "review",
  } as Task;
  let decisions = 0;
  await page.route("**/api/state", (route) =>
    route.fulfill({
      json: {
        ...snapshot,
        tasks: epic ? [qa, shader, epic, ...standaloneTasks] : standaloneTasks,
      },
    }),
  );
  await page.route("**/api/studio/requests", (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      epic: true,
      prompt: title,
    });
    epic = {
      ...base,
      id: "boss_epic_fixture",
      title,
      prompt: title,
      state: "draft",
      epic: {
        requestId: crypto.randomUUID(),
        outline: ["Shader implementation", "QA verification"],
        phase: "working",
        managerCodex: false,
        activeTaskId: qa.id,
      },
    };
    return route.fulfill({ status: 202, json: epic });
  });
  await page.route("**/api/tasks/*_fixture/events", (route) => {
    const taskId = route.request().url().includes(shader.id)
      ? shader.id
      : epic?.id;
    return route.fulfill({
      json: [
        {
          id: 188,
          taskId,
          kind: taskId === shader.id ? "worker.started" : "epic.assigned",
          message:
            taskId === shader.id
              ? "OpenCode session started."
              : "Assigned the shader to Shader Artist.",
          createdAt: now,
        },
      ],
    });
  });
  await page.route(
    "**/api/studio/epics/boss_epic_fixture/decision",
    (route) => {
      expect(route.request().postDataJSON()).toEqual({ action: "close" });
      decisions++;
      epic = {
        ...epic!,
        state: "completed",
        finishedAt: now,
        epic: { ...epic!.epic!, phase: "closed" },
      };
      return route.fulfill({ json: epic });
    },
  );

  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption(room.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Epics", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start an epic in Studio" }).click();
  await page
    .getByRole("textbox", { name: "What should the team work on?" })
    .fill(title);
  await page.getByRole("button", { name: "Submit task", exact: true }).click();
  const board = page.getByRole("region", { name: "Epic task board" });
  await expect(board).toBeVisible();
  const verification = board.getByRole("region", { name: "QA verification" });
  await expect(
    verification.locator('[aria-label="Owner approval"]'),
  ).toContainText("Check shader");
  await expect(
    page.getByRole("button", { name: "Approve and close epic" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Epic activity" }),
  ).toContainText("Assigned the shader");

  await board.getByRole("button", { name: /Build shader/ }).click();
  const comments = page.getByRole("region", { name: "Task comments" });
  await expect(comments).toContainText("Shader Artist");
  await expect(comments).toContainText("tested its material parameters");
  await expect(comments).toContainText("boss/shield.gdshader");
  await page.getByText(/Execution logs ·/).click();
  await expect(page.getByLabel("Run output")).toContainText(
    "OpenCode session started.",
  );
  await page.getByRole("button", { name: title, exact: true }).click();

  epic = {
    ...epic!,
    epic: {
      ...epic!.epic!,
      phase: "awaiting_owner",
      summary: "The shader passed QA.",
    },
  };
  qa.state = "completed";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page.locator('[data-run-id="boss_epic_fixture"] .run-item').click();
  await expect(board).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await expect(page.getByText("The shader passed QA.")).toBeVisible();
  await page
    .getByRole("button", { name: "Approve and close epic", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Epic closed", exact: true }),
  ).toBeVisible();
  expect(decisions).toBe(1);
});
