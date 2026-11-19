import { expect, test } from "@playwright/test";

for (const view of ["row", "details", "world"] as const) {
  test(`a failed task can be deleted from ${view} while pending work and task records stay intact`, async ({
    page,
    request,
  }) => {
    const snapshot = await (await request.get("/api/state")).json();
    const original = snapshot.tasks.find((t: any) => t.state === "failed");
    expect(original).toBeTruthy();
    const failed = {
      ...original,
      id: "ui_failed_delete_fixture",
      title: "Failed task deletion fixture",
      prompt: "UI fixture; never execute",
      error: "Fixture failure",
      projectId: "workspace",
      departmentId: "infra",
      agentId: "infra_manager",
      agentInstanceId: "infra_manager",
      updatedAt: new Date().toISOString(),
    };
    const pending = {
      ...failed,
      id: "ui_pending_delete_fixture",
      title: "Pending task deletion fixture",
      state: "awaiting_approval",
      agentId: "infra_network",
      agentInstanceId: "infra_network",
      startedAt: null,
      finishedAt: null,
      approvedAt: null,
      error: null,
    };
    const cleared = new Set<string>(snapshot.clearedTaskIds);
    const deleted: string[][] = [];
    await page.route("**/api/state", (route) =>
      route.fulfill({
        json: {
          ...snapshot,
          managerActivity: null,
          tasks: [failed, pending, ...snapshot.tasks],
          clearedTaskIds: [...cleared],
        },
      }),
    );
    await page.route("**/api/tasks/ui_*_delete_fixture/events", (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route("**/api/tasks/history/clear", (route) => {
      const ids = route.request().postDataJSON().taskIds;
      deleted.push(ids);
      ids.forEach((id: string) => cleared.add(id));
      return route.fulfill({ json: { cleared: ids } });
    });
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption("infra");
    if (view === "world") {
      await page
        .getByRole("navigation")
        .getByRole("button", { name: "Studio World", exact: true })
        .click();
      await expect(page.locator('[data-dev="infra_manager"]')).toHaveAttribute(
        "data-state",
        "failed",
      );
      await page
        .getByRole("button", { name: "Inspect infra_manager", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Delete task", exact: true })
        .click();
      await expect(page.locator('[data-dev="infra_manager"]')).toHaveAttribute(
        "data-state",
        "idle",
      );
    } else {
      await page
        .getByRole("navigation")
        .getByRole("button", { name: "Tasks", exact: true })
        .click();
      const row = page.locator(`[data-run-id="${failed.id}"]`);
      if (view === "details") {
        await row.locator(".run-item").click();
        await page
          .getByRole("button", { name: "Delete task", exact: true })
          .click();
      } else
        await row
          .getByRole("button", { name: `Delete ${failed.title}`, exact: true })
          .click();
      await expect(row).toHaveCount(0);
      await expect(page.locator(`[data-run-id="${pending.id}"]`)).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: `Delete ${pending.title}`,
          exact: true,
        }),
      ).toHaveCount(0);
    }
    expect(deleted).toEqual([[failed.id]]);
    await page.reload();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Tasks", exact: true })
      .click();
    await expect(page.locator(`[data-run-id="${failed.id}"]`)).toHaveCount(0);
    expect(
      await (
        await request.get(`/api/tasks/${original.id}`, { maxRetries: 1 })
      ).json(),
    ).toEqual(original);
  });
}
