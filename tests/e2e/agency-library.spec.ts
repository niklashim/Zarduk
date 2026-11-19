import { expect, test } from "@playwright/test";
test("the full Agency library is categorized, searchable, paginated and available offline", async ({
  page,
  request,
}) => {
  const org = await (await request.get("/api/org")).json();
  const jobs = await (await request.get("/api/org/agency/imports")).json();
  const job = jobs.find((j: { state: string }) => j.state === "completed");
  expect(job).toBeTruthy();
  expect(job.total).toBe(283);
  expect(job.failures).toEqual([]);
  const profiles = org.templates.filter(
    (t: { source?: { revision: string } }) =>
      t.source?.revision === job.revision,
  );
  expect(profiles.length).toBeGreaterThanOrEqual(283);
  expect(
    new Set(profiles.map((t: { discipline: string }) => t.discipline)).size,
  ).toBe(18);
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
}) => {
  const before = await (await request.get("/api/org")).json();
  const start = await (await request.get("/api/state")).json();
  const template = before.templates
    .filter(
      (t: { source?: { path: string } }) =>
        t.source?.path === "engineering/engineering-devops-automator.md",
    )
    .at(-1);
  const id = `library_room_${Date.now()}`;
  const roomResponse = await request.post("/api/org/departments", {
    data: {
      id,
      name: "Library placement check",
      projectId: start.projects[0].id,
      description: "Browser-test room",
      accent: "#9876bc",
      disabled: false,
    },
  });
  expect(roomResponse.ok()).toBe(true);
  try {
    await page.goto("/");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Agents", exact: true })
      .click();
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
      .selectOption(id);
    const card = drawer.locator(`[data-agent-template="${template.id}"]`);
    await card
      .getByRole("button", {
        name: `Add ${template.name} to room`,
        exact: true,
      })
      .click();
    await expect(drawer.getByRole("status")).toContainText("Added");
    await card.dragTo(drawer.locator('[data-room-drop="infra"]'));
    await expect(drawer.getByRole("status")).toContainText(
      "DevOps & Infrastructure",
    );
    const after = await (await request.get("/api/org")).json();
    const instances = after.instances.filter(
      (a: { id: string; templateId: string }) =>
        a.templateId === template.id &&
        !before.instances.some((old: { id: string }) => old.id === a.id),
    );
    expect(instances).toHaveLength(2);
    expect(
      new Set(instances.map((a: { departmentId: string }) => a.departmentId)),
    ).toEqual(new Set([id, "infra"]));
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
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption(id);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio World", exact: true })
      .click();
    const placed = instances.find(
      (a: { departmentId: string }) => a.departmentId === id,
    );
    await expect(
      page.getByRole("button", { name: `Inspect ${placed.id}`, exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: "test-results/zarduk-agency-room.png",
      fullPage: true,
    });
  } finally {
    // Discover new fixture instances even if a UI assertion failed after creation.
    const org = await (await request.get("/api/org")).json();
    for (const a of org.instances.filter(
      (a: { id: string; templateId: string }) =>
        a.templateId === template.id &&
        !before.instances.some((old: { id: string }) => old.id === a.id),
    ))
      await request.post(`/api/org/instances/${a.id}/remove`, { data: {} });
    await request.post(`/api/org/departments/${id}`, {
      data: { disabled: true },
    });
  }
});
