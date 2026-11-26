import { expect, test } from "@playwright/test";

test("Studio filters current work and keeps workflow help on demand; Tasks shows the report and usage", async ({
  page,
  request,
}) => {
  const state = await (await request.get("/api/state")).json();
  // Browser-only history fixture: this check must also pass after the owner has
  // cleared every completed task. Never restore or modify their real history.
  const completed = {
    changes: [],
    createdAt: new Date().toISOString(),
    prompt: "Check the toolbar.",
    result: "The toolbar is keyboard accessible.",
    id: "compact_history_fixture",
    title: "Completed history display check",
    projectId: "workspace",
    departmentId: "studio",
    state: "completed",
    provider: "local",
    model: "browser-fixture",
    intake: undefined,
    assignment: { instanceName: "History reviewer" },
    usage: { source: "opencode", inputTokens: 20, outputTokens: 10 },
  };
  const pending = {
    ...completed,
    result: undefined,
    id: "review_fixture",
    title: "Review toolbar request",
    state: "awaiting_approval",
    approvalType: "review",
  };
  const queued = {
    ...completed,
    result: undefined,
    id: "queue_fixture",
    title: "Queued toolbar work",
    state: "queued",
  };
  await page.route("**/api/tasks/review_fixture/events", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/state", (route) =>
    route.fulfill({ json: { ...state, tasks: [pending, queued, completed] } }),
  );
  await page.route("**/api/tasks/compact_history_fixture/events", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("button")).toHaveText([
    "Studio",
    "Studio World",
    "Room Chat",
    "Agents",
    "Tasks",
    "Logs",
    "Settings & Connectors",
  ]);
  await expect(page.locator("main textarea:visible")).toHaveCount(2);
  const guide = page
    .locator("details")
    .filter({
      has: page.getByText("Which workflow should I use?", { exact: true }),
    });
  await expect(guide.locator("dl")).toBeHidden();
  await guide.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(guide.locator("dl")).toBeVisible();
  await page.keyboard.press("Enter");
  const activity = page.getByRole("group", { name: "Studio activity" });
  await activity.getByRole("button", { name: "Queued 1", exact: true }).click();
  await expect(
    page.getByRole("button", { name: queued.title, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: pending.title, exact: true }),
  ).toHaveCount(0);
  await activity
    .getByRole("button", { name: "Needs review 1", exact: true })
    .click();
  await page.getByRole("button", { name: pending.title, exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Requested work" }),
  ).toContainText(pending.prompt);
  await nav.getByRole("button", { name: "Studio", exact: true }).click();
  await page.screenshot({
    path: "test-results/zarduk-compact-studio.png",
    fullPage: true,
  });
  await nav.getByRole("button", { name: "Tasks", exact: true }).click();
  await page.locator(`[data-run-id="${completed.id}"] .run-item`).click();
  await expect(page.locator(".run-facts")).toContainText(
    completed.assignment.instanceName,
  );
  await expect(
    page.getByRole("region", { name: "Specialist report" }),
  ).toContainText(completed.result);
  await expect(page.locator(".run-facts")).toContainText("Tokens");
  await expect(page.locator(".run-facts")).toContainText(completed.model);
  await expect(
    page.getByRole("button", { name: "Approve & run Codex (read-only)" }),
  ).toHaveCount(0);
  await page.screenshot({
    path: "test-results/zarduk-compact-tasks.png",
    fullPage: true,
  });
  await nav.getByRole("button", { name: "Settings & Connectors", exact: true }).click();
  const codex = await (await request.get("/api/codex")).json();
  const connection = page.getByRole("region", {
    name:
      codex.adapter === "opencode" ? "OpenCode connection" : "Codex connection",
    exact: true,
  });
  await expect(connection).toContainText(
    codex.adapter === "opencode"
      ? codex.host?.authentication?.status === "authenticated"
        ? "Connected"
        : "Sign-in required in OpenCode"
      : codex.host?.authentication?.status === "authenticated"
        ? "Signed in ·"
        : codex.error || "Not verified",
    { timeout: 15000 },
  );
  await expect(
    page.getByLabel("Configure agent", { exact: true }),
  ).toBeVisible();
  expect((await (await request.get("/api/state")).json()).tasks).toEqual(
    state.tasks,
  );
});

test("World X and Agents remove only the selected instance and preserve task history", async ({
  page,
  request,
}) => {
  const ids: string[] = [];
  const create = async (name: string) => {
    const response = await request.post(
      "/api/org/instances/studio_engineer/clone",
      { data: { name } },
    );
    expect(response.status()).toBe(201);
    const agent = (await response.json()).instance;
    ids.push(agent.id);
    return agent;
  };
  try {
    const world = await create(`World removal ${Date.now()}`);
    const response = await request.post("/api/org/tasks", {
      data: {
        projectId: "workspace",
        departmentId: "studio",
        agentInstanceId: world.id,
        title: "Removal history check",
        prompt: "Analyze a complex multi-file bug. Read only.",
        provider: "cloud",
      },
    });
    expect(response.status()).toBe(201);
    const task = await response.json();
    await request.post(`/api/tasks/${task.id}/reject`, {
      data: { reject: true },
    });
    const before = await (await request.get(`/api/tasks/${task.id}`)).json();
    await page.goto("/");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio World", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: `Remove ${world.name} from room`,
        exact: true,
      })
      .click();
    await expect(page.locator(`[data-dev="${world.id}"]`)).toHaveCount(0);
    await expect(
      page.getByRole("complementary", {
        name: "Studio World inspector",
        exact: true,
      }),
    ).toHaveCount(0);
    expect(await (await request.get(`/api/tasks/${task.id}`)).json()).toEqual(
      before,
    );
    await expect(page.locator('[data-dev="studio_engineer"]')).toBeVisible();
    const other = await create(`Agents removal ${Date.now()}`);
    await page.reload();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Agents", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Categorized agent library" }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: `Remove ${other.name} from room`,
        exact: true,
      })
      .click();
    await expect(
      page.locator(`[data-agent-instance="${other.id}"]`),
    ).toHaveCount(0);
    await page.screenshot({
      path: "test-results/zarduk-compact-agents.png",
      fullPage: true,
    });
  } finally {
    const state = await (await request.get("/api/state")).json();
    const taskIds = state.tasks
      .filter(
        (t: any) =>
          ids.includes(t.agentInstanceId) &&
          ["completed", "failed", "cancelled", "interrupted"].includes(t.state),
      )
      .map((t: any) => t.id);
    if (taskIds.length)
      await request.post("/api/tasks/history/clear", { data: { taskIds } });
    for (const id of ids) {
      const org = await (await request.get("/api/org")).json();
      if (org.instances.some((a: any) => a.id === id && !a.removedAt))
        await request.post(`/api/org/instances/${id}/remove`, { data: {} });
    }
  }
});
