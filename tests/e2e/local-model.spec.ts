import { expect, test } from "@playwright/test";
test("shared Ollama picker lists installed models and synchronizes header and server room without starting work", async ({
  page,
  request,
}) => {
  const health = await (await request.get("/api/health")).json();
  test.skip(
    health.ollama.models.length < 2,
    "Two installed models must be discoverable for this picker check",
  );
  const before = await (await request.get("/api/state")).json();
  let selected = health.ollama.model;
  const next = health.ollama.models.find((m: string) => m !== selected);
  expect(next).toBeTruthy();
  const changed: string[] = [];
  await page.route("**/api/health", (route) =>
    route.fulfill({
      json: { ...health, ollama: { ...health.ollama, model: selected } },
    }),
  );
  await page.route("**/api/ollama/model", (route) => {
    selected = route.request().postDataJSON().model;
    changed.push(selected);
    return route.fulfill({ json: { model: selected } });
  });
  await page.goto("/");
  const header = page
    .locator(".titlebar")
    .getByRole("combobox", { name: "Default Ollama model", exact: true });
  await expect(header).toHaveValue(selected);
  for (const model of health.ollama.models)
    await expect(header.locator(`option[value="${model}"]`)).toHaveCount(1);
  await header.selectOption(next);
  await expect(header).toHaveValue(next);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Inspect ollama station", exact: true })
    .click();
  const inspector = page.getByRole("complementary", {
    name: "Studio World inspector",
    exact: true,
  });
  await expect(
    inspector.getByRole("combobox", {
      name: "Default Ollama model",
      exact: true,
    }),
  ).toHaveValue(next);
  await inspector
    .getByRole("combobox", { name: "Default Ollama model", exact: true })
    .selectOption(health.ollama.model);
  await expect(header).toHaveValue(health.ollama.model);
  expect(changed).toEqual([next, health.ollama.model]);
  expect((await (await request.get("/api/state")).json()).tasks).toEqual(
    before.tasks,
  );
});

test("the selected 16K shared default is exposed consistently by API and Connectors", async ({
  page,
  request,
}) => {
  const health = await (await request.get("/api/health")).json();
  const settings = await (await request.get("/api/settings")).json();
  const connection = await (await request.get("/api/opencode")).json();
  expect(settings.ollamaModel).toBe(health.ollama.model);
  expect(settings.opencodeModel).toBe(health.ollama.model);
  expect(connection.managerLocalModel).toBe(health.ollama.model);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  await page.getByRole("button", { name: /Local LLM/ }).click();
  await expect(
    page
      .locator("main")
      .getByRole("combobox", { name: "Default Ollama model", exact: true }),
  ).toHaveValue(health.ollama.model);
  await page.screenshot({
    path: "test-results/shared-ollama-model.png",
    fullPage: true,
  });
});
