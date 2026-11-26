import { expect, requireLive, selectRoom, test } from "./support/fixtures.js";
test("Studio submission stays visible through routing, specialist preparation, reload and explicit approval", async ({
  page,
  request,
}) => {
  const before = await (await request.get("/api/state")).json();
  let task: any;
  let approvals = 0;
  await page.route("**/api/state", (route) =>
    route.fulfill({
      json: {
        ...before,
        managerActivity: null,
        tasks: task ? [task, ...before.tasks] : before.tasks,
      },
    }),
  );
  await page.route("**/api/tasks/intake_ui_fixture/events", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/studio/requests", (route) => {
    const input = route.request().postDataJSON();
    expect(input.epic).toBeUndefined();
    expect(input.workflow).toBeUndefined();
    task = {
      createdAt: new Date().toISOString(),
      changes: [],
      dependencies: [],
      id: "intake_ui_fixture",
      title: input.prompt,
      prompt: input.prompt,
      projectId: input.projectId,
      departmentId: input.departmentId,
      executionMode: input.executionMode,
      state: "draft",
      model: "Pending assignment",
      provider: "cloud",
      agentInstanceId: "studio_manager",
      assignment: undefined,
      startedAt: null,
      finishedAt: null,
      error: null,
      intake: {
        requestId: input.requestId,
        fingerprint: "fixture",
        originalPrompt: input.prompt,
        phase: "queued",
      },
    };
    return route.fulfill({ status: 202, json: task });
  });
  await page.route("**/api/codex", (route) =>
    route.fulfill({
      json: {
        adapter: "opencode",
        enabled: true,
        host: {
          executionAvailable: true,
          authentication: { status: "authenticated" },
        },
      },
    }),
  );
  await page.route(
    "**/api/tasks/intake_ui_fixture/approve-execution",
    (route) => {
      approvals++;
      expect(route.request().postDataJSON()).toEqual({
        approveCloudExecution: true,
        checkpoint: true,
      });
      task = {
        ...task,
        state: "queued",
        approvalDecision: "approved_execution",
      };
      return route.fulfill({ json: task });
    },
  );
  await page.goto("/");
  await page.getByRole("checkbox", { name: "Review a plan first" }).check();
  await page
    .getByRole("textbox", { name: "What should one specialist do?" })
    .fill("Prepare a focused UI improvement");
  await page.getByRole("button", { name: "Submit task", exact: true }).click();
  await expect(page.locator('[data-run-id="intake_ui_fixture"]')).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Specialist execution plan" }),
  ).toContainText("Waiting for Project Manager");
  expect(approvals).toBe(0);
  task = {
    ...task,
    agentInstanceId: "studio_engineer",
    assignment: {
      instanceName: "Senior Developer",
      instanceId: "studio_engineer",
      readOnly: false,
      permissions: {
        tools: "project",
        workspace: "edit",
        projectIds: ["workspace"],
        sensitive: [],
      },
    },
    model: "Codex · approval required",
    intake: { ...task.intake, phase: "preparing" },
  };
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page.locator('[data-run-id="intake_ui_fixture"] .run-item').click();
  await expect(
    page.getByRole("region", { name: "Specialist execution plan" }),
  ).toContainText("preparing a plan locally");
  expect(approvals).toBe(0);
  task = {
    ...task,
    state: "awaiting_approval",
    approvalType: "cloud",
    intake: {
      ...task.intake,
      phase: "awaiting_review",
      preparationModel: "ollama/fixture",
      plan: {
        summary: "Improve the requested UI",
        steps: ["Inspect the existing panel", "Apply a small layout fix"],
        validation: ["Check the affected layout"],
      },
    },
  };
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page.locator('[data-run-id="intake_ui_fixture"] .run-item').click();
  const plan = page.getByRole("region", { name: "Specialist execution plan" });
  await expect(plan).toContainText("Apply a small layout fix");
  await expect(plan).toContainText("Check the affected layout");
  expect(approvals).toBe(0);
  await page
    .getByRole("button", {
      name: "Approve Codex project tools & checkpoint",
      exact: true,
    })
    .click();
  await expect.poll(() => approvals).toBe(1);
  expect((await (await request.get("/api/state")).json()).tasks).toEqual(
    before.tasks,
  );
});

test("@live a real saved specialist plan is visible in Tasks and World without starting execution", async ({
  page,
  request,
  studio,
}) => {
  // The real local manager routes a plan-first request and a specialist
  // prepares the plan; nothing runs until the owner approves.
  requireLive();
  test.setTimeout(300000);
  const created = await request.post("/api/studio/requests", {
    data: {
      requestId: crypto.randomUUID(),
      projectId: studio.room.projectId,
      departmentId: studio.room.id,
      executionMode: "local",
      prompt:
        "Add a short CONTRIBUTING.md that explains how to run the project. Keep it under 20 lines.",
    },
  });
  expect(created.status()).toBeLessThan(300);
  const { id } = await created.json();
  let task: any;
  await expect
    .poll(
      async () => {
        task = await (await request.get(`/api/tasks/${id}`)).json();
        return task.state === "failed" ? `failed: ${task.error}` : task.state;
      },
      { timeout: 280000, intervals: [2000, 3000] },
    )
    .toBe("awaiting_approval");
  expect(task.intake?.plan?.summary).toBeTruthy();
  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption(task.departmentId);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page.locator(`[data-run-id="${task.id}"] .run-item`).click();
  const plan = page.getByRole("region", { name: "Specialist execution plan" });
  await expect(plan).toContainText(task.intake.plan.summary);
  await expect(plan).toContainText(task.intake.preparationModel);
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: `Inspect ${task.agentInstanceId}`,
      exact: true,
    })
    .click();
  await expect(plan).toContainText(task.intake.plan.summary);
  await expect(
    page.getByRole("complementary", {
      name: "Studio World inspector",
      exact: true,
    }),
  ).toContainText("Approval");
  // Viewing the plan must not change or start the task. (The live snapshot is
  // a slim card, so compare the fields that matter rather than whole objects.)
  expect(
    await (await request.get(`/api/tasks/${task.id}`)).json(),
  ).toMatchObject({
    id: task.id,
    state: "awaiting_approval",
    startedAt: null,
    intake: { plan: { summary: task.intake.plan.summary } },
  });
});

test("Codex manager approval discloses what is sent and has a separate control", async ({
  page,
  request,
}) => {
  const snapshot = await (await request.get("/api/state")).json();
  const room = snapshot.organization.departments.find(
    (d: any) => d.id === "studio",
  );
  const task = {
    ...snapshot.tasks[0],
    id: "manager_approval_ui_fixture",
    title: "Select a specialist for a scope review",
    prompt: "Select a specialist for a scope review",
    projectId: room.projectId,
    departmentId: room.id,
    provider: "local",
    agentId: "dev_manager",
    agentInstanceId: "studio_manager",
    state: "awaiting_approval",
    approvalType: "manager",
    assignment: undefined,
    startedAt: null,
    intake: {
      phase: "queued",
      originalPrompt: "Select a specialist for a scope review",
    },
  };
  await page.route("**/api/state", (route) =>
    route.fulfill({ json: { ...snapshot, tasks: [task, ...snapshot.tasks] } }),
  );
  await page.route("**/api/tasks/manager_approval_ui_fixture/events", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/codex", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        adapter: "opencode",
        host: { executionAvailable: true },
        subscriptionModel: "openai/gpt-6.2-sol",
      },
    }),
  );
  let approvals = 0;
  await page.route(
    "**/api/tasks/manager_approval_ui_fixture/approve-manager",
    (route) => {
      expect(route.request().postDataJSON()).toEqual({
        model: "openai/gpt-6.2-sol",
        approveManagerCodex: true,
      });
      approvals++;
      return route.fulfill({ json: task });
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
  await page
    .locator('[data-run-id="manager_approval_ui_fixture"] .run-item')
    .click();
  await expect(
    page.getByText(
      "Routing sends this request and saved room agent profiles to Codex.",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /approve.*(plan|checkpoint|run)/i }),
  ).toHaveCount(0);
  expect(approvals).toBe(0);
  await page
    .getByRole("button", { name: "Approve Codex routing · openai/gpt-6.2-sol" })
    .click();
  await expect.poll(() => approvals).toBe(1);
});

test("Quick task completes one specialist tag and submits it directly", async ({
  page,
  studio,
}) => {
  await page.goto("/");
  // Mentions list the room's specialists (the coordinator is not one).
  await selectRoom(page, studio.room.id);
  const field = page.getByRole("textbox", {
    name: "What should one specialist do?",
  });
  await field.fill("@");
  const suggestions = page.getByLabel("Specialist mentions");
  const first = suggestions.getByRole("button").first();
  await expect(first).toBeVisible();
  const name = (await first.innerText()).trim();
  await field.press("Tab");
  await expect(
    page.getByRole("button", { name: `Remove mention of ${name}` }),
  ).toBeVisible();
  await expect(field).toHaveValue("");
  const state = await (await page.request.get("/api/state")).json();
  const selectedRoom = await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .inputValue();
  const agent = state.organization.instances.find(
    (a: { name: string; departmentId: string }) =>
      a.name === name && a.departmentId === selectedRoom,
  );
  await field.fill("Move the toolbar");
  await page.route("**/api/studio/requests", (route) =>
    route.fulfill({ status: 409, json: { error: "Fixture captured" } }),
  );
  const sent = page.waitForRequest((request) =>
    request.url().endsWith("/api/studio/requests"),
  );
  await page.getByRole("button", { name: "Submit task", exact: true }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    specialistId: agent.id,
    workflow: "single",
    prompt: "Move the toolbar",
  });
});
