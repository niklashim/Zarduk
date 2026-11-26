import { expect, openPage, selectRoom, test } from "./support/fixtures.js";

test("general workspace startup has no engine UI or engine validation requests", async ({
  page,
  request,
}) => {
  const validationRequests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/validations")) validationRequests.push(r.url());
  });
  await page.goto("/");
  await expect(
    page.getByRole("combobox", { name: "Selected department", exact: true }),
  ).toHaveValue("studio");
  await expect(
    page.getByRole("combobox", { name: "Selected workspace", exact: true }),
  ).toHaveValue("workspace");
  await expect(page.getByText(/Godot/i).filter({ visible: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  await page
    .locator("main details > summary")
    .filter({ hasText: /^Workspace$/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Workspace files", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Godot/i).filter({ visible: true })).toHaveCount(
    0,
  );
  expect(validationRequests).toEqual([]);
  const state = await (await request.get("/api/state")).json();
  expect(state.projects.map((p: { id: string }) => p.id)).toEqual([
    "workspace",
  ]);
  expect(state.projects[0].path).toBe("/workspaces/main");
  expect(
    (
      await request.post("/api/validations", {
        data: { projectId: "workspace" },
      })
    ).status(),
  ).toBe(410);
  await page.screenshot({
    path: "test-results/zarduk-workspace.png",
    fullPage: true,
  });
});

test("archived task history remains readable without rebinding old scopes to the new workspace", async ({
  page,
  request,
}) => {
  const before = await (await request.get("/api/state")).json();
  // A task from a workspace that is no longer configured (browser-only).
  const now = new Date().toISOString();
  const archived = {
    id: "archived_history_fixture",
    title: "Archived workspace fixture",
    prompt: "Historical task from a removed workspace.",
    projectId: "retired_project_fixture",
    departmentId: "studio",
    state: "completed",
    provider: "local",
    model: "fixture",
    result: "Historical output.",
    changes: [],
    dependencies: [],
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    finishedAt: now,
  };
  await page.route("**/api/state", (route) =>
    route.fulfill({ json: { ...before, tasks: [archived, ...before.tasks] } }),
  );
  await page.route(`**/api/tasks/${archived.id}/events`, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/");
  await openPage(page, "Tasks");
  await expect(page.locator(`[data-run-id="${archived.id}"]`)).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: /Show archived workspace history/ })
    .check();
  await page.locator(`[data-run-id="${archived.id}"] .run-item`).click();
  await expect(
    page.getByText(`Archived workspace · ${archived.projectId}`),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve & prepare Codex handoff" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cancel task", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Selected workspace", exact: true }),
  ).toHaveValue("workspace");
  expect((await (await request.get("/api/state")).json()).tasks).toEqual(
    before.tasks,
  );
  await page.screenshot({
    path: "test-results/zarduk-archived-history.png",
    fullPage: true,
  });
});

test("World opens the complete agent drawer and shows the actual general team", async ({
  page,
  studio,
}) => {
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  await openPage(page, "Studio World");
  for (const { id } of studio.members)
    await expect(
      page.getByRole("button", { name: `Inspect ${id}`, exact: true }),
    ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Inspect dev_world", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Agent library", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Studio team and skill library",
  });
  await expect(
    dialog.getByRole("region", { name: "Categorized agent library" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "Search agent templates" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.screenshot({
    path: "test-results/zarduk-general-studio.png",
    fullPage: true,
  });
});
