import catalog from "../../apps/server/catalog/agency.json" with { type: "json" };
import {
  expect,
  openPage,
  selectRoom,
  test,
  unique,
} from "./support/fixtures.js";

test("the full Agency library is categorized, searchable, paginated and available offline", async ({
  page,
  request,
}) => {
  // The library ships with Zarduk (apps/server/catalog), so a fresh install
  // has every profile without a network import.
  const org = await (await request.get("/api/org")).json();
  const profiles = org.templates.filter(
    (t: { source?: { revision: string } }) =>
      t.source?.revision === catalog.revision,
  );
  expect(profiles.length).toBeGreaterThanOrEqual(catalog.profiles.length);
  expect(
    new Set(profiles.map((t: { discipline: string }) => t.discipline)).size,
  ).toBe(new Set(catalog.profiles.map((p) => p.path.split("/")[0])).size);
  const target = profiles.find(
    (t: { source: { path: string } }) =>
      t.source.path === "engineering/engineering-frontend-developer.md",
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Agents", exact: true })
    .click();
  const drawer = page.getByRole("region", {
    name: "Categorized agent library",
  });
  await expect(
    drawer.getByRole("button", { name: "Next templates" }),
  ).toBeEnabled();
  await expect(drawer.locator("[data-agent-template]")).toHaveCount(24);
  await drawer
    .getByRole("combobox", { name: "Agent template category" })
    .selectOption("Security");
  await expect(drawer).toContainText("Security reviews, threat analysis");
  await drawer
    .getByRole("combobox", { name: "Agent template category" })
    .selectOption("Engineering");
  await drawer
    .getByRole("textbox", { name: "Search agent templates" })
    .fill(target.name);
  const card = drawer.locator(`[data-agent-template="${target.id}"]`);
  await expect(card).toBeVisible();
  await card
    .getByRole("button", { name: `Preview ${target.name}`, exact: true })
    .click();
  const preview = drawer.getByRole("region", {
    name: "Imported template preview",
  });
  await expect(preview).toContainText(target.instructions.slice(0, 80));
  await preview.getByText("Source & MIT license", { exact: true }).click();
  await expect(preview).toContainText(
    "Copyright (c) 2025 AgentLand Contributors",
  );
  await page.screenshot({
    path: "test-results/zarduk-agency-catalog.png",
    fullPage: true,
  });
  await preview.getByRole("button", { name: "Close template preview" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/zarduk-agency-phone.png",
    fullPage: true,
  });
});

test("one template creates separate instances with the selected room access policy", async ({
  page,
  request,
  cleanup,
}) => {
  const first = await cleanup.studio({
    team: "empty",
    name: unique("Library placement"),
  });
  const second = await cleanup.studio({
    team: "empty",
    name: unique("Library drop target"),
  });
  const before = await (await request.get("/api/org")).json();
  const start = await (await request.get("/api/state")).json();
  const template = before.templates
    .filter(
      (t: { source?: { path: string } }) =>
        t.source?.path === "engineering/engineering-devops-automator.md",
    )
    .at(-1);
  await page.goto("/");
  await openPage(page, "Agents");
  const initialDepartment = await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .inputValue();
  const drawer = page.getByRole("region", {
    name: "Categorized agent library",
  });
  await drawer
    .getByRole("textbox", { name: "Search agent templates" })
    .fill(template.name);
  await drawer
    .getByRole("combobox", { name: "Agent destination room" })
    .selectOption(first.room.id);
  const card = drawer.locator(`[data-agent-template="${template.id}"]`);
  await card
    .getByRole("button", {
      name: `Add ${template.name} to room`,
      exact: true,
    })
    .click();
  await expect(drawer.getByRole("status")).toContainText("Added");
  await card.dragTo(drawer.locator(`[data-room-drop="${second.room.id}"]`));
  await expect(drawer.getByRole("status")).toContainText(second.room.name);
  const after = await (await request.get("/api/org")).json();
  const instances = after.instances.filter(
    (a: { id: string; templateId: string }) =>
      a.templateId === template.id &&
      !before.instances.some((old: { id: string }) => old.id === a.id),
  );
  expect(instances).toHaveLength(2);
  expect(
    new Set(instances.map((a: { departmentId: string }) => a.departmentId)),
  ).toEqual(new Set([first.room.id, second.room.id]));
  for (const a of instances) {
    const projectTools =
      after.departments.find((d: any) => d.id === a.departmentId)
        ?.executionAccess === "project";
    expect(a.permissions.workspace).toBe(projectTools ? "edit" : "read");
    expect(a.permissions.sensitive).toEqual([]);
    expect(a.executionTool).toBe(projectTools ? "opencode" : "ollama");
    expect(a.preferredProvider).toBe(projectTools ? "cloud" : "local");
  }
  expect((await (await request.get("/api/state")).json()).tasks.length).toBe(
    start.tasks.length,
  );
  await expect(
    page.getByRole("combobox", { name: "Selected department", exact: true }),
  ).toHaveValue(initialDepartment);
  await selectRoom(page, first.room.id);
  await openPage(page, "Studio World");
  const placed = instances.find(
    (a: { departmentId: string }) => a.departmentId === first.room.id,
  );
  await expect(
    page.getByRole("button", { name: `Inspect ${placed.id}`, exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/zarduk-agency-room.png",
    fullPage: true,
  });
});
