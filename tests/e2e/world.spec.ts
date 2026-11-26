import { expect, selectRoom, test } from "./support/fixtures.js";

// A connected gateway as the UI would see it; a fresh install has no account.
const gateway = {
  backend: "opencode-v2",
  ready: true,
  enabled: true,
  connected: true,
  version: "fixture",
  subscriptionModel: "openai/gpt-fixture-sol",
  freeModels: [{ id: "fixture-free", name: "Fixture Free" }],
  managerModel: "fixture-free",
  managerLocalFallback: false,
  managerLocalModel: "fixture-local",
  managerCooldown: { until: 0, error: "" },
};

test("Studio World exposes configured agents, live infrastructure and manager controls", async ({
  page,
  studio,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/opencode", (route) =>
    route.fulfill({ json: gateway }),
  );
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Studio World", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.studio-scene [role="button"][aria-label$=" station"]'),
  ).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Inspect codex station", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: "test-results/studio-world-first.png",
    fullPage: true,
  });
  for (const { id } of studio.members) {
    const actor = page.getByRole("button", {
      name: `Inspect ${id}`,
      exact: true,
    });
    await expect(actor).toBeVisible();
    await actor.click();
    await expect(
      page.getByRole("complementary", {
        name: "Studio World inspector",
        exact: true,
      }),
    ).toContainText(id);
    await page
      .getByRole("button", { name: "Close Studio World inspector" })
      .click();
  }
  await page
    .getByRole("button", { name: "Inspect opencode station", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Studio World inspector",
      exact: true,
    }),
  ).toContainText("Cloud tasks require explicit approval");
  const connection = page.getByRole("region", {
    name: "OpenCode connection",
    exact: true,
  });
  await expect(connection).toContainText(gateway.subscriptionModel);
  await expect(connection).toContainText("Connected");
  await expect(connection).toContainText("Enabled · approval required");
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page
    .getByRole("button", { name: "Inspect ollama station", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Studio World inspector",
      exact: true,
    }),
  ).toContainText("Ollama API");
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page
    .getByRole("button", { name: "Inspect manager task board" })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Studio World inspector",
      exact: true,
    }),
  ).toContainText("Current");
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page.screenshot({
    path: "test-results/studio-world-desktop.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
  await page.getByRole("button", { name: "Create a task" }).click();
  await expect(
    page.getByRole("heading", { name: "Quick task", exact: true }),
  ).toBeVisible();
});

test("server room reports connection errors and recovers without claiming a connection prematurely", async ({
  page,
  request,
}) => {
  const status = await (await request.get("/api/opencode")).json();
  let offline = true;
  await page.route("**/api/opencode", (route) =>
    offline
      ? route.fulfill({
          status: 503,
          json: { error: "OpenCode unavailable (UI fixture)" },
        })
      : route.continue(),
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Inspect opencode station", exact: true })
    .click();
  const connection = page.getByRole("region", {
    name: "OpenCode connection",
    exact: true,
  });
  await expect(connection.getByRole("alert")).toContainText(
    "OpenCode unavailable (UI fixture)",
  );
  await expect(connection).not.toContainText("Connected");
  offline = false;
  await expect(connection.getByRole("alert")).toHaveCount(0, {
    timeout: 20000,
  });
  await expect(connection).toContainText(
    status.subscriptionModel || "Unavailable",
  );
});
test("server room reports a disabled OpenCode backend without crashing", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/opencode", (route) =>
    route.fulfill({ json: { backend: "legacy", ready: false } }),
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Inspect opencode station", exact: true })
    .click();
  const connection = page.getByRole("region", {
    name: "OpenCode connection",
    exact: true,
  });
  await expect(connection.getByRole("alert")).toContainText(
    "OpenCode backend is unavailable",
  );
  await expect(connection).not.toContainText("Connected");
  expect(errors).toEqual([]);
});

test("World remains accessible at phone widths with reduced motion", async ({
  page,
  request,
  studio,
}) => {
  const team = await (
    await request.get(`/api/org/registry?departmentId=${studio.room.id}`)
  ).json();
  const reviewer = team.find((a: { id: string }) => a.id === studio.tester.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await selectRoom(page, studio.room.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Studio World", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  const jumps = page.getByRole("group", { name: "Map shortcuts" });
  const map = page.locator("#studio-office-map");
  await jumps.getByRole("button", { name: "Server room" }).click();
  await expect
    .poll(() => map.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  await jumps.getByRole("button", { name: "Office" }).click();
  await expect.poll(() => map.evaluate((node) => node.scrollLeft)).toBe(0);
  await page
    .getByRole("button", { name: `${reviewer.name} details`, exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Studio World inspector",
      exact: true,
    }),
  ).toContainText(reviewer.specialty);
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page.screenshot({
    path: "test-results/studio-world-phone.png",
    fullPage: true,
  });
});

test("World review shortcut, history reports and on-demand logs preserve board navigation", async ({
  page,
  request,
}) => {
  const state = await (await request.get("/api/state")).json();
  const room = state.organization.departments.find(
    (room: { id: string }) => room.id === "studio",
  );
  const base = {
    projectId: room.projectId,
    departmentId: room.id,
    title: "Fixture",
    provider: "local",
    model: "fixture",
    prompt: "Review the toolbar",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    changes: [],
    dependencies: [],
  };
  const completed = {
    ...base,
    id: "world_done",
    state: "completed",
    title: "Toolbar check",
    result: "Keyboard navigation passed.",
  };
  const epic = {
    ...base,
    id: "world_review",
    state: "draft",
    title: "Toolbar epic",
    epic: {
      phase: "awaiting_owner",
      outline: ["Check"],
      summary: "Ready for sign-off",
    },
  };
  const queued = {
    ...base,
    id: "world_queue",
    state: "queued",
    title: "Another task",
  };
  await page.route("**/api/state", (route) =>
    route.fulfill({ json: { ...state, tasks: [epic, queued, completed] } }),
  );
  let logReads = 0;
  await page.route("**/api/tasks/world_done/events", (route) => {
    logReads++;
    return route.fulfill({
      json: [
        {
          id: 10,
          taskId: completed.id,
          createdAt: base.createdAt,
          kind: "run.completed",
          message: "Check finished",
        },
      ],
    });
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  const shortcut = page.getByRole("button", {
    name: "Needs review · 1",
    exact: true,
  });
  await shortcut.click();
  const inspector = page.getByRole("complementary", {
    name: "Studio World inspector",
  });
  await expect(
    inspector.getByRole("button", { name: /Toolbar epic/ }),
  ).toBeVisible();
  await expect(
    inspector.getByRole("button", { name: /Another task/ }),
  ).toHaveCount(0);
  await inspector.getByRole("button", { name: "Current · 2" }).click();
  await expect(
    inspector.getByRole("button", { name: /Another task/ }),
  ).toBeVisible();
  await inspector.getByRole("button", { name: "History · 1" }).click();
  await inspector.getByRole("button", { name: /Toolbar check/ }).click();
  await expect(
    inspector.getByRole("region", { name: "Specialist report" }),
  ).toHaveText(/Keyboard navigation passed/);
  expect(logReads).toBe(0);
  await inspector.getByText("Recent task events", { exact: true }).click();
  await expect(inspector.getByLabel("Dev recent logs")).toContainText(
    "Check finished",
  );
  expect(logReads).toBe(1);
  await inspector.getByRole("button", { name: /Back to task board/ }).click();
  await expect(
    inspector.getByRole("button", { name: "History · 1" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(shortcut).toBeFocused();
});
