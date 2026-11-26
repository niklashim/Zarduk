import { expect, test } from "@playwright/test";
test("provider guides share a gateway check and hand a Claude brief to the task editor", async ({
  page,
}) => {
  let gatewayChecks = 0,
    accountChecks = 0,
    draftRequests = 0;
  await page.route("**/api/settings", async (route) =>
    route.fulfill({
      json: {
        executionBackend: "opencode-v2",
        claudeConfigured: true,
        claudeModel: "claude-fixture",
        claudeAuth: "console",
        ollamaModel: "local-fixture",
      },
    }),
  );
  await page.route("**/api/claude/status", (route) =>
    route.fulfill({
      json: {
        claudeConfigured: true,
        claudeModel: "claude-fixture",
        claudeAuth: "console",
        login: { pending: false },
      },
    }),
  );
  await page.route("**/api/opencode", (route) => {
    gatewayChecks++;
    return route.fulfill({
      json: {
        ready: true,
        enabled: false,
        version: "fixture",
        connected: false,
        freeModels: [],
        managerModel: "local",
        managerCooldown: { until: 0, error: "" },
      },
    });
  });
  await page.route("**/api/claude/check", (route) => {
    accountChecks++;
    return route.fulfill({ json: { model: "claude-fixture" } });
  });
  await page.route("**/api/claude/brief", (route) => {
    draftRequests++;
    expect(route.request().postDataJSON()).toEqual({
      prompt: "Move this button",
    });
    return route.fulfill({ json: { brief: "Move the button beside Submit." } });
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  const group = page.getByRole("group", { name: "Select a connection" });
  await expect(
    page.getByRole("heading", { name: "OpenCode worker" }),
  ).toBeVisible();
  await group.getByRole("button", { name: /Codex/ }).click();
  await expect(
    page.getByRole("button", { name: "Connect ChatGPT subscription" }),
  ).toBeEnabled();
  await group.getByRole("button", { name: /Local LLM/ }).click();
  await expect(
    page.getByRole("heading", { name: "Set up Ollama" }),
  ).toBeVisible();
  await group.getByRole("button", { name: /Claude/ }).click();
  expect(accountChecks).toBe(0);
  expect(draftRequests).toBe(0);
  await expect(
    page.getByText("Connected · Claude Console sign-in · claude-fixture"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(
    page.getByText("Model access verified for claude-fixture."),
  ).toBeVisible();
  await page.getByLabel("Task idea").fill("Move this button");
  await page
    .getByRole("button", { name: "Generate brief with Claude" })
    .click();
  await page.getByRole("button", { name: "Open in task editor" }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("textbox", { name: "Instructions", exact: true }),
  ).toHaveValue("Move the button beside Submit.");
  expect([gatewayChecks, accountChecks, draftRequests]).toEqual([1, 1, 1]);
});
