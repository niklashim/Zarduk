import { expect, test } from "@playwright/test";

test("header creates and selects an empty studio without disturbing existing teams or tasks", async ({
  page,
  request,
}) => {
  const before = await (await request.get("/api/state")).json();
  const name = `Studio creation check ${Date.now()}`;
  let id: string | undefined;
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "New studio", exact: true }).click();
    const dialog = page.getByRole("dialog", {
      name: "Create a studio",
      exact: true,
    });
    await expect(dialog.getByLabel("Studio name")).toBeFocused();
    await dialog.getByLabel("Studio name").fill(name);
    await expect(dialog.getByLabel("Starting team")).toHaveValue("general");
    await dialog.getByLabel("Starting team").selectOption("empty");
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await dialog
      .getByRole("button", { name: "Create studio", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    const after = await (await request.get("/api/state")).json();
    const room = after.organization.departments.find(
      (d: any) => d.name === name,
    );
    id = room.id;
    await expect(
      page.getByRole("combobox", { name: "Selected department", exact: true }),
    ).toHaveValue(id!);
    expect(room.executionAccess).toBe("restricted");
    expect(
      after.organization.instances.filter((a: any) => a.departmentId === id),
    ).toEqual([]);
    expect(after.tasks).toEqual(before.tasks);
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: "Selected department", exact: true }),
    ).toHaveValue(id!);
    await page.getByRole("button", { name: "New studio", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  } finally {
    if (id)
      await request.post(`/api/org/departments/${id}`, {
        data: { disabled: true },
      });
  }
});

test("Godot studio shows its configured specialists at distinct desks and retains manager roles", async ({
  page,
  request,
}) => {
  const org = await (await request.get("/api/org")).json();
  const room = org.departments.find(
    (d: any) => !d.disabled && d.name === "Godot Game Studio",
  );
  expect(room).toBeTruthy();
  const members = org.instances.filter(
    (a: any) => a.departmentId === room.id && !a.removedAt,
  );
  expect(members.length).toBeGreaterThan(0);
  const definitions = await (
    await request.get(`/api/org/registry?departmentId=${room.id}`)
  ).json();
  const managerCount = members.filter(
    (a: any) =>
      org.templates.find((t: any) => t.id === a.templateId)?.baseRole ===
      "dev_manager",
  ).length;
  expect(
    definitions.filter((a: any) => a.baseRole === "dev_manager"),
  ).toHaveLength(managerCount);
  for (const d of definitions) {
    expect(d.source).toContain("msitarzewski/agency-agents");
    expect(d.profileMarkdown.length).toBeGreaterThan(8000);
  }
  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption(room.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  const positions = [];
  for (const member of members) {
    await expect(
      page.getByRole("button", { name: `Inspect ${member.id}`, exact: true }),
    ).toBeVisible();
    const actor = page.locator(`[data-dev="${member.id}"]`);
    positions.push(
      `${await actor.getAttribute("data-target-x")}/${await actor.getAttribute("data-target-y")}`,
    );
  }
  expect(new Set(positions).size).toBe(members.length);
  await page.screenshot({
    path: "test-results/godot-studio.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
