import { expect, requireLive, test } from "./support/fixtures.js";

test("@live the single-task API still prepares persistent review tasks without execution", async ({
  page,
  request,
  studio,
}) => {
  // The Project Manager model routes and plans each request for real.
  requireLive();
  test.setTimeout(480000);
  const connection = await (await request.get("/api/opencode")).json();
  test.skip(
    connection.managerModel !== "local" &&
      !connection.managerLocalFallback &&
      connection.managerCooldown?.until > Date.now(),
    "Free manager quota exhausted and local fallback disabled",
  );
  const owned: string[] = [];
  try {
    await page.goto("/");
    // Its own room with the General team, so the manager has specialists.
    const room = studio.room;
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption(room.id);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Tasks", exact: true })
      .click();
    // The cloud half needs a connected, enabled Codex subscription.
    const cloud = connection.connected && connection.enabled;
    if (!cloud)
      test
        .info()
        .annotations.push({
          type: "note",
          description: "Codex not connected: cloud preparation not checked",
        });
    for (const [mode, prompt] of [
      ["local", "Review a short description for clarity"],
      ...(cloud
        ? [
            [
              "codex",
              "Investigate a complex multi-file bug; propose a scoped fix",
            ],
          ]
        : []),
    ]) {
      const text = `Browser preparation check ${Date.now()}: ${prompt}. Plan only; execution requires separate approval.`;
      const response = await request.post("/api/studio/requests", {
        data: {
          requestId: crypto.randomUUID(),
          prompt: text,
          executionMode: mode,
          projectId: room.projectId,
          departmentId: room.id,
        },
      });
      expect(response.status()).toBe(202);
      const t = await response.json();
      owned.push(t.id);
      await expect(page.locator(`[data-run-id="${t.id}"]`)).toBeVisible();
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/tasks/${t.id}`)).json()).state,
          { timeout: 220000 },
        )
        .toBe("awaiting_approval");
      const ready = await (await request.get(`/api/tasks/${t.id}`)).json();
      expect(ready.intake.plan.steps.length).toBeGreaterThan(0);
      expect(ready.startedAt).toBeNull();
      expect(ready.provider).toBe(mode === "codex" ? "cloud" : "local");
    }
  } finally {
    for (const id of owned) {
      const t = await (await request.get(`/api/tasks/${id}`)).json();
      if (t.state === "awaiting_approval")
        await request.post(`/api/tasks/${id}/reject`, {
          data: { reject: true },
        });
      else if (t.state === "draft")
        await request.post(`/api/tasks/${id}/cancel`, { data: {} });
    }
    if (owned.length)
      await request.post("/api/tasks/history/clear", {
        data: { taskIds: owned },
      });
  }
});

test("dashboard connects to real backend, task editor is accessible, and navigation survives refresh", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Quick task", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Studio activity")).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  // An empty task list repeats "New task" in its placeholder.
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Create a task" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Task title")).toBeFocused();
  await dialog.getByLabel("Task title").fill("Browser task draft");
  await dialog
    .getByLabel("Instructions")
    .fill("Draft only; this test does not start an inference run.");
  await expect(
    // The header defaults to Local mode.
    dialog.getByRole("button", { name: "Approve & queue locally" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  for (const name of ["Agents", "Tasks", "Logs", "Settings & Connectors"]) {
    await page
      .getByRole("navigation")
      .getByRole("button", { name, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name, exact: true, level: 1 }),
    ).toBeVisible();
  }
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Zarduk", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
for (const size of [
  { width: 1440, height: 1000 },
  { width: 1024, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`responsive layout ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Quick task", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Studio activity")).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    // Poll: the layout settles once the first state snapshot has rendered.
    await expect
      .poll(async () => {
        const quickTask = await page
          .getByRole("heading", { name: "Quick task", exact: true })
          .boundingBox();
        const epic = await page
          .getByRole("heading", { name: "Epic", exact: true })
          .boundingBox();
        if (!quickTask || !epic) return "missing";
        if (size.width > 760)
          return epic.x > quickTask.x && epic.y === quickTask.y
            ? "side by side"
            : `epic ${epic.x},${epic.y} quick ${quickTask.x},${quickTask.y}`;
        return epic.y > quickTask.y
          ? "stacked"
          : `epic ${epic.y} quick ${quickTask.y}`;
      })
      .toBe(size.width > 760 ? "side by side" : "stacked");
    if (size.width < 650) {
      const chat = await page
        .getByRole("heading", { name: "Quick task", exact: true })
        .boundingBox();
      const input = await page
        .getByRole("textbox", { name: "What should one specialist do?" })
        .boundingBox();
      expect(input!.y - chat!.y).toBeLessThan(650);
      await expect(
        page
          .getByRole("navigation")
          .getByRole("button", { name: "Tasks", exact: true }),
      ).toBeVisible();
    }
    await page.screenshot({
      path: `test-results/dashboard-${size.width}.png`,
      fullPage: true,
    });
  });
}
