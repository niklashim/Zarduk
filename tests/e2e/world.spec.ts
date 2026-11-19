import { test, expect } from "@playwright/test";
const roles = ["studio_manager", "studio_engineer", "studio_reviewer"];
test("Studio World exposes configured agents, live infrastructure and manager controls", async ({
  page,
  request,
}) => {
  const gateway = await (await request.get("/api/opencode")).json();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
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
  for (const id of roles) {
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
  await expect(connection).toContainText(
    gateway.freeModels.find(
      (m: { id: string }) => m.id === gateway.managerModel,
    )?.name || gateway.managerModel,
  );
  if (gateway.managerCooldown.until > Date.now())
    await expect(connection).toContainText("Rate limited until");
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
  ).toContainText("persistent queue");
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page.screenshot({
    path: "test-results/studio-world-desktop.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
  await page.getByRole("button", { name: "Talk to the Director" }).click();
  await expect(
    page.getByRole("heading", { name: "New task", exact: true }),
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
}) => {
  const team = await (
    await request.get("/api/org/registry?departmentId=studio")
  ).json();
  const reviewer = team.find((a: { id: string }) => a.id === "studio_reviewer");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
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
