import {
  expect,
  openPage,
  removeRoom,
  test,
  unique,
} from "./support/fixtures.js";

test("header creates and selects an empty studio without disturbing existing teams or tasks", async ({
  page,
  request,
}) => {
  const before = await (await request.get("/api/state")).json();
  const name = unique("Studio creation check");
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
    await expect(
      dialog.getByRole("checkbox", { name: /Allow project tools/ }),
    ).not.toBeChecked();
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

test("the General team is created from the dialog and each member gets its own desk in Studio World", async ({
  page,
  request,
}) => {
  const name = unique("General team check");
  let id: string | undefined;
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "New studio", exact: true }).click();
    const dialog = page.getByRole("dialog", {
      name: "Create a studio",
      exact: true,
    });
    await dialog.getByLabel("Studio name").fill(name);
    await expect(dialog.getByLabel("Starting team")).toHaveValue("general");
    await expect(dialog).toContainText(
      "Project Manager, Developer and QA Tester",
    );
    await dialog
      .getByRole("button", { name: "Create studio", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    const org = await (await request.get("/api/org")).json();
    const room = org.departments.find((d: any) => d.name === name);
    id = room.id;
    const members = org.instances.filter(
      (a: any) => a.departmentId === id && !a.removedAt,
    );
    expect(members.map((a: any) => a.templateId).sort()).toEqual([
      "local_developer_v1",
      "local_project_manager_v1",
      "local_qa_tester_v1",
    ]);
    // Only the coordinator is a manager; nobody gets edit access by default.
    const registry = await (
      await request.get(`/api/org/registry?departmentId=${id}`)
    ).json();
    expect(
      registry.filter((a: any) => a.baseRole === "dev_manager"),
    ).toHaveLength(1);
    for (const a of members) expect(a.permissions.workspace).toBe("read");
    await expect(
      page.getByRole("combobox", { name: "Selected department", exact: true }),
    ).toHaveValue(id!);
    await openPage(page, "Studio World");
    const positions = new Set<string>();
    for (const member of members) {
      await expect(
        page.getByRole("button", { name: `Inspect ${member.id}`, exact: true }),
      ).toBeVisible();
      const actor = page.locator(`[data-dev="${member.id}"]`);
      positions.add(
        `${await actor.getAttribute("data-target-x")}/${await actor.getAttribute("data-target-y")}`,
      );
    }
    expect(positions.size).toBe(members.length);
    await page.screenshot({
      path: "test-results/general-studio.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
  } finally {
    if (id) await removeRoom(request, id);
  }
});
