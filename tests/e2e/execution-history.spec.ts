import { test, expect } from "@playwright/test";

test("header mode persists and is captured by each durable submission without starting execution", async ({
  page,
  request,
}) => {
  const before = await (await request.get("/api/state")).json();
  const submitted: any[] = [];
  await page.route("**/api/state", (route) =>
    route.fulfill({
      json: { ...before, tasks: [...submitted, ...before.tasks] },
    }),
  );
  await page.route("**/api/tasks/header_fixture_*/events", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/studio/requests", (route) => {
    const input = route.request().postDataJSON();
    expect(input.workflow).toBe("single");
    expect(input.epic).toBeUndefined();
    const task = {
      createdAt: new Date().toISOString(),
      changes: [],
      dependencies: [],
      id: `header_fixture_${submitted.length}`,
      title: input.prompt,
      prompt: input.prompt,
      projectId: input.projectId,
      departmentId: input.departmentId,
      executionMode: input.executionMode,
      provider: input.executionMode === "codex" ? "cloud" : "local",
      state: "draft",
      startedAt: null,
      finishedAt: null,
      assignment: undefined,
      intake: {
        requestId: input.requestId,
        fingerprint: "fixture",
        originalPrompt: input.prompt,
        phase: "queued",
      },
    };
    submitted.push(task);
    return route.fulfill({ status: 202, json: task });
  });
  await page.goto("/");
  const epicDraft = page.getByRole("textbox", {
    name: "What should the team deliver?",
  });
  await epicDraft.fill("Keep this epic draft while submitting a quick task");
  const selector = page.getByRole("radiogroup", { name: "Execution mode" });
  for (const [label, mode] of [
    ["Local", "local"],
    ["Cloud", "codex"],
  ]) {
    await selector.getByRole("radio", { name: label, exact: true }).click();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio", exact: true })
      .click();
    await expect(epicDraft).toHaveValue(
      "Keep this epic draft while submitting a quick task",
    );
    await page
      .getByRole("textbox", { name: "What should one specialist do?" })
      .fill(`${label} durable fixture`);
    await page
      .getByRole("button", { name: "Submit task", exact: true })
      .click();
    await expect(
      page.locator(`[data-run-id="header_fixture_${submitted.length - 1}"]`),
    ).toBeVisible();
    expect(submitted.at(-1).executionMode).toBe(mode);
    expect(submitted.at(-1).startedAt).toBeNull();
  }
  await page.reload();
  await expect(
    selector.getByRole("radio", { name: "Cloud", exact: true }),
  ).toBeChecked();
  await selector.getByRole("radio", { name: "Cloud", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    selector.getByRole("radio", { name: "Local", exact: true }),
  ).toBeChecked();
  expect((await (await request.get("/api/state")).json()).tasks).toEqual(
    before.tasks,
  );
});

test("Clear history is scoped, reversible after reload, and leaves a waiting task intact", async ({
  page,
  request,
}) => {
  const state = await (await request.get("/api/state")).json();
  const source = state.organization.instances.find(
    (a: any) => a.id === "studio_engineer",
  );
  const roomId = `history_check_${Date.now()}`;
  let instanceId: string | undefined, pendingId: string | undefined;
  await request.post("/api/org/departments", {
    data: {
      id: roomId,
      name: "History button check",
      description: "UI fixture",
      projectId: "workspace",
      accent: "#9876bc",
      disabled: false,
    },
  });
  try {
    const created = await request.post("/api/org/instances", {
      data: {
        templateId: source.templateId,
        departmentId: roomId,
        name: "History inspector",
      },
    });
    expect(created.ok()).toBe(true);
    instanceId = (await created.json()).instance.id;
    const create = async (title: string) => {
      const r = await request.post("/api/org/tasks", {
        data: {
          projectId: "workspace",
          departmentId: roomId,
          agentInstanceId: instanceId,
          title,
          prompt: "Read-only fixture",
          provider: "cloud",
        },
      });
      expect(r.status()).toBe(201);
      return r.json();
    };
    const pending = await create("Waiting history fixture");
    pendingId = pending.id;
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption(roomId);
    await page
      .getByRole("radiogroup", { name: "Execution mode" })
      .getByRole("radio", { name: "Cloud", exact: true })
      .click();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Tasks", exact: true })
      .click();
    await expect(
      page.getByRole("combobox", { name: "Selected department", exact: true }),
    ).toHaveValue(roomId);
    await page
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Create a task",
      exact: true,
    });
    await dialog.getByLabel("Task title").fill("Finished history fixture");
    await dialog
      .getByLabel("Instructions")
      .fill("Read-only UI fixture; do not execute without approval.");
    await expect(
      dialog.getByRole("combobox", { name: "Specialist", exact: true }),
    ).toHaveValue(instanceId!);
    await dialog
      .getByRole("button", { name: "Queue for cloud approval", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    const updated = await (await request.get("/api/state")).json();
    const finished = updated.tasks.find(
      (t: any) =>
        t.agentInstanceId === instanceId &&
        t.title === "Finished history fixture",
    );
    expect(finished).toMatchObject({
      executionMode: "codex",
      provider: "cloud",
      state: "awaiting_approval",
      startedAt: null,
    });
    await page
      .getByRole("button", { name: "Reject proposed work", exact: true })
      .click();
    await expect(page.locator(`[data-run-id="${finished.id}"]`)).toContainText(
      "cancelled",
    );
    const original = await (
      await request.get(`/api/tasks/${finished.id}`)
    ).json();
    await page
      .getByRole("button", { name: "Clear history", exact: true })
      .click();
    await expect(page.locator(`[data-run-id="${finished.id}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-run-id="${pending.id}"]`)).toBeVisible();
    await page.reload();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Tasks", exact: true })
      .click();
    await expect(page.locator(`[data-run-id="${finished.id}"]`)).toHaveCount(0);
    await page
      .getByRole("button", { name: "Restore history", exact: true })
      .click();
    await expect(page.locator(`[data-run-id="${finished.id}"]`)).toBeVisible();
    expect(
      await (await request.get(`/api/tasks/${finished.id}`)).json(),
    ).toEqual(original);
    expect(
      (await (await request.get(`/api/tasks/${pending.id}`)).json()).state,
    ).toBe("awaiting_approval");
    await page.screenshot({
      path: "test-results/zarduk-execution-history.png",
      fullPage: true,
    });
  } finally {
    if (pendingId)
      await request.post(`/api/tasks/${pendingId}/reject`, {
        data: { reject: true },
      });
    if (instanceId) {
      const state = await (await request.get("/api/state")).json();
      const taskIds = state.tasks
        .filter(
          (t: any) =>
            t.agentInstanceId === instanceId &&
            ["completed", "failed", "cancelled", "interrupted"].includes(
              t.state,
            ),
        )
        .map((t: any) => t.id);
      if (taskIds.length)
        await request.post("/api/tasks/history/clear", { data: { taskIds } });
    }
    if (instanceId)
      await request.post(`/api/org/instances/${instanceId}/remove`, {
        data: {},
      });
    await request.post(`/api/org/departments/${roomId}`, {
      data: { disabled: true },
    });
  }
});
