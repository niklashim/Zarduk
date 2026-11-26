import { expect, openPage, selectRoom, test } from "./support/fixtures.js";

test("themes apply at once and persist across reloads in this browser", async ({
  page,
}) => {
  await page.goto("/");
  await openPage(page, "Settings & Connectors");
  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-theme", /.+/);
  const accent = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--ah"),
    );
  const original = await accent();
  // The radio itself is visually hidden behind its swatch card.
  const card = (name: string) =>
    page.locator("label.theme-option").filter({ hasText: name });
  await card("Graphite").click();
  await expect(html).toHaveAttribute("data-theme", "graphite");
  await expect.poll(accent).not.toBe(original);
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "graphite");
  await openPage(page, "Settings & Connectors");
  await expect(page.getByRole("radio", { name: /^Graphite/ })).toBeChecked();
  await card("Original").click();
  await expect(html).not.toHaveAttribute("data-theme", /.+/);
});

const toCloudDialog = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: "Use full agent profiles" });

async function switchToCloud(page: import("@playwright/test").Page) {
  await page
    .getByRole("radiogroup", { name: "Execution mode" })
    .getByRole("radio", { name: "Cloud", exact: true })
    .click();
}

test("profile swap popup suggests full profiles for Cloud and files a dismissal under the bell", async ({
  page,
  request,
  studio,
}) => {
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  // No suggestion while the compact General team matches Local mode.
  const toCloud = toCloudDialog(page);
  await expect(toCloud).toHaveCount(0);
  await switchToCloud(page);
  await expect(toCloud).toContainText(
    `${studio.room.name} uses compact local agents while Cloud is selected`,
  );
  // "Not now" hides it but keeps it in the notification history.
  await toCloud.getByRole("button", { name: "Not now", exact: true }).click();
  await expect(toCloud).toHaveCount(0);
  await page.getByRole("button", { name: "Notifications (1 new)" }).click();
  const history = page.getByRole("dialog", { name: "Notification history" });
  await expect(history).toContainText(
    "Switch agents to full profiles for Cloud",
  );
  await expect(history).toContainText(studio.developer.name);
  await history
    .getByRole("button", { name: "Review switch", exact: true })
    .click();
  await expect(history).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Notifications", exact: true }),
  ).toBeVisible();
  // Reopened with the per-agent list; nothing changes until the owner confirms.
  const agents = toCloud.getByRole("checkbox", { name: /tokens/ });
  await expect(agents).toHaveCount(studio.members.length);
  await agents.first().uncheck();
  await expect(
    toCloud.getByRole("button", {
      name: `Switch ${studio.members.length - 1} agents`,
      exact: true,
    }),
  ).toBeEnabled();
  await toCloud.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    toCloud.getByRole("button", { name: "Review and switch" }),
  ).toBeVisible();
  const org = await (await request.get("/api/org")).json();
  for (const a of studio.members)
    expect(
      org.instances.find((i: { id: string }) => i.id === a.id).templateId,
    ).toBe(a.templateId);
});

test("confirming the profile swap moves agents to their full library profiles", async ({
  page,
  request,
  studio,
}) => {
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  await switchToCloud(page);
  const toCloud = toCloudDialog(page);
  await toCloud.getByRole("button", { name: "Review and switch" }).click();
  await toCloud
    .getByRole("button", {
      name: `Switch ${studio.members.length} agents`,
      exact: true,
    })
    .click();
  await expect(toCloud).toHaveCount(0);
  const org = await (await request.get("/api/org")).json();
  for (const a of studio.members) {
    const now = org.instances.find((i: { id: string }) => i.id === a.id);
    const template = org.templates.find(
      (t: { id: string }) => t.id === now.templateId,
    );
    expect(template.source?.repository).toContain("agency-agents");
    // Name, permissions and room stay as they were.
    expect(now).toMatchObject({
      name: a.name,
      departmentId: a.departmentId,
      permissions: a.permissions,
    });
  }
});

test("an approval waiting for the owner is filed in the notification history and opens its task", async ({
  page,
  request,
  studio,
}) => {
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  await expect(
    page.getByRole("button", { name: "Notifications", exact: true }),
  ).toBeVisible();
  // A new task waiting for approval while the dashboard is open.
  const response = await request.post("/api/org/tasks", {
    data: {
      projectId: studio.room.projectId,
      departmentId: studio.room.id,
      agentInstanceId: studio.developer.id,
      title: "Notification bell fixture",
      prompt: "Read-only browser-test fixture; never execute.",
      provider: "cloud",
    },
  });
  expect(response.status()).toBe(201);
  const task = await response.json();
  expect(task.state).toBe("awaiting_approval");
  await page.getByRole("button", { name: "Notifications (1 new)" }).click();
  const history = page.getByRole("dialog", { name: "Notification history" });
  await expect(history).toContainText("Waiting for your approval");
  await expect(history).toContainText(task.title);
  await history.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator(`[data-run-id="${task.id}"]`)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Tasks", exact: true, level: 1 }),
  ).toBeVisible();
  // Removing the entry leaves the task alone.
  await page
    .getByRole("button", { name: "Notifications", exact: true })
    .click();
  await history
    .getByRole("button", {
      name: "Remove “Waiting for your approval”",
      exact: true,
    })
    .click();
  await expect(history).toContainText("Nothing yet.");
  expect(
    (await (await request.get(`/api/tasks/${task.id}`)).json()).state,
  ).toBe("awaiting_approval");
});

test("revert asks for confirmation and sends one explicit request", async ({
  page,
  request,
  studio,
}) => {
  const now = new Date().toISOString();
  const run = {
    id: "revert_ui_fixture",
    title: "Revert fixture",
    prompt: "Browser-only fixture; never executed.",
    projectId: studio.room.projectId,
    departmentId: studio.room.id,
    agentInstanceId: studio.developer.id,
    state: "completed",
    provider: "local",
    model: "fixture",
    result: "Edited two files.",
    changes: [
      { kind: "modified", path: "README.md" },
      { kind: "added", path: "notes.md" },
    ],
    checkpointRef: "refs/zarduk/checkpoints/fixture",
    dependencies: [],
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    finishedAt: now,
  };
  let task: Record<string, unknown> = run;
  const reverts: unknown[] = [];
  await page.route("**/api/state", async (route) => {
    const live = await (await route.fetch()).json();
    return route.fulfill({ json: { ...live, tasks: [task, ...live.tasks] } });
  });
  await page.route(`**/api/tasks/${run.id}/events`, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(`**/api/tasks/${run.id}/revert`, (route) => {
    reverts.push(route.request().postDataJSON());
    task = { ...run, revertedAt: new Date().toISOString() };
    return route.fulfill({ json: task });
  });
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  await openPage(page, "Tasks");
  await page.locator(`[data-run-id="${run.id}"] .run-item`).click();
  await page.getByText("Changes & review (2)").click();
  await page
    .getByRole("button", { name: "Revert changes…", exact: true })
    .click();
  const confirm = page.getByRole("group", { name: "Confirm revert" });
  await expect(confirm).toContainText("Restore 2 files");
  await confirm.getByRole("button", { name: "Keep changes" }).click();
  await expect(confirm).toHaveCount(0);
  expect(reverts).toEqual([]);
  await page
    .getByRole("button", { name: "Revert changes…", exact: true })
    .click();
  await confirm
    .getByRole("button", { name: "Revert changes", exact: true })
    .click();
  await expect(page.getByText(/Changes reverted/)).toBeVisible();
  expect(reverts).toEqual([{ confirmRevert: true }]);
  expect(
    (await (await request.get("/api/state")).json()).tasks.some(
      (t: { id: string }) => t.id === run.id,
    ),
  ).toBe(false);
});

test("project guidance editor saves AGENTS.md, guards discards and reloads it from the folder", async ({
  page,
  request,
}) => {
  const url = "/api/projects/workspace/guidance";
  const original = await (await request.get(url)).json();
  // This writes the real file; it is restored whatever happens below.
  try {
    await page.goto("/");
    await openPage(page, "Settings & Connectors");
    const editor = page.getByRole("textbox", {
      name: "AGENTS.md for Workspace",
    });
    await expect(editor).toHaveValue(original.markdown);
    const save = page.getByRole("button", { name: "Save AGENTS.md" });
    const discard = page.getByRole("button", { name: "Discard changes" });
    await expect(save).toBeDisabled();
    await editor.fill(`${original.markdown}\n- Draft rule`);
    await discard.click();
    await expect(editor).toHaveValue(original.markdown);
    const updated = `${original.markdown.trimEnd()}\n\n- Browser test rule ${Date.now()}\n`;
    await editor.fill(updated);
    await save.click();
    await expect(page.getByRole("status")).toContainText(
      "Saved. New tasks use this guidance.",
    );
    expect((await (await request.get(url)).json()).markdown).toBe(updated);
    await page.reload();
    await openPage(page, "Settings & Connectors");
    await expect(editor).toHaveValue(updated);
    // A change made outside the dashboard shows up on Reload.
    const current = await (await request.get(url)).json();
    expect(
      (
        await request.post(url, {
          data: { markdown: original.markdown, expectedDigest: current.digest },
        })
      ).ok(),
    ).toBe(true);
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(editor).toHaveValue(original.markdown);
    await expect(page.getByRole("status")).toContainText(
      "Reloaded from the project folder.",
    );
  } finally {
    const current = await (await request.get(url)).json();
    if (current.markdown !== original.markdown)
      await request.post(url, {
        data: { markdown: original.markdown, expectedDigest: current.digest },
      });
  }
});

test("unsent task and epic text survives switching pages and reloading", async ({
  page,
  studio,
}) => {
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  const task = page.getByLabel("What should one specialist do?");
  const epic = page.getByLabel("What should the team deliver?");
  await task.fill("Move the toolbar below the title");
  await epic.fill("Ship a checkout page");
  await openPage(page, "Agents");
  await openPage(page, "Studio");
  await expect(task).toHaveValue("Move the toolbar below the title");
  await expect(epic).toHaveValue("Ship a checkout page");
  await page.reload();
  await selectRoom(page, studio.room.id);
  await expect(task).toHaveValue("Move the toolbar below the title");
  // Drafts are per room: clearing here leaves nothing behind.
  await task.fill("");
  await epic.fill("");
});
