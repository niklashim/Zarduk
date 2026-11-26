import { expect, openPage, selectRoom, test } from "./support/fixtures.js";

for (const view of ["row", "details", "world"] as const) {
  test(`a failed task can be deleted from ${view} while pending work and task records stay intact`, async ({
    page,
    request,
    studio,
  }) => {
    const snapshot = await (await request.get("/api/state")).json();
    // Browser-only tasks for a real room: nothing here is ever executed.
    const now = new Date().toISOString();
    const failed = {
      id: "ui_failed_delete_fixture",
      title: "Failed task deletion fixture",
      prompt: "UI fixture; never execute",
      state: "failed",
      error: "Fixture failure",
      projectId: studio.room.projectId,
      departmentId: studio.room.id,
      agentId: studio.manager.id,
      agentInstanceId: studio.manager.id,
      provider: "local",
      model: "fixture",
      changes: [],
      dependencies: [],
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      finishedAt: now,
      approvedAt: now,
      exitCode: 1,
    };
    const pending = {
      ...failed,
      id: "ui_pending_delete_fixture",
      title: "Pending task deletion fixture",
      state: "awaiting_approval",
      agentId: studio.developer.id,
      agentInstanceId: studio.developer.id,
      startedAt: null,
      finishedAt: null,
      approvedAt: null,
      exitCode: null,
      error: null,
    };
    const cleared = new Set<string>(snapshot.clearedTaskIds);
    const deleted: string[][] = [];
    await page.route("**/api/state", async (route) => {
      const live = await (await route.fetch()).json();
      return route.fulfill({
        json: {
          ...live,
          managerActivity: null,
          tasks: [failed, pending, ...live.tasks],
          clearedTaskIds: [...cleared],
        },
      });
    });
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
    await selectRoom(page, studio.room.id);
    const manager = page.locator(`[data-dev="${studio.manager.id}"]`);
    if (view === "world") {
      await openPage(page, "Studio World");
      await expect(manager).toHaveAttribute("data-state", "failed");
      await page
        .getByRole("button", {
          name: `Inspect ${studio.manager.id}`,
          exact: true,
        })
        .click();
      await page
        .getByRole("button", { name: "Delete task", exact: true })
        .click();
      await expect(manager).toHaveAttribute("data-state", "idle");
    } else {
      await openPage(page, "Tasks");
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
    await openPage(page, "Tasks");
    await expect(page.locator(`[data-run-id="${failed.id}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-run-id="${pending.id}"]`)).toBeVisible();
    // The server's own records are untouched.
    expect((await (await request.get("/api/state")).json()).tasks).toEqual(
      snapshot.tasks,
    );
  });
}
