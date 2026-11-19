import { expect, test } from "@playwright/test";
test("World model dropdown persists local and Codex choices without changing access or executing tasks", async ({
  page,
  request,
}) => {
  const before = await (await request.get("/api/state")).json();
  const org = await (await request.get("/api/org")).json();
  const health = await (await request.get("/api/health")).json();
  test.skip(
    !health.ollama.models.length,
    "Ollama must be running to verify real model preference changes",
  );
  const source = org.instances.find((a: any) => a.id === "infra_network");
  const response = await request.post("/api/org/instances", {
    data: {
      templateId: source.templateId,
      departmentId: "infra",
      name: `Model picker check ${Date.now()}`,
    },
  });
  expect(response.ok()).toBe(true);
  const { instance } = await response.json();
  try {
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption("infra");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio World", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Inspect ${instance.id}`, exact: true })
      .click();
    const picker = page.getByRole("combobox", {
      name: "Agent model",
      exact: true,
    });
    await picker.selectOption(`local:${health.ollama.model}`);
    const current = async () =>
      (await (await request.get("/api/org")).json()).instances.find(
        (a: any) => a.id === instance.id,
      );
    await expect
      .poll(async () => (await current()).preferredModel)
      .toBe(health.ollama.model);
    expect((await current()).preferredProvider).toBe("local");
    expect((await current()).permissions).toEqual(instance.permissions);
    expect((await current()).executionTool).toBe(instance.executionTool);
    const gateway = await (await request.get("/api/opencode")).json();
    if (gateway.connected) {
      await expect(picker.locator('option[value="cloud"]')).toBeEnabled();
      await picker.selectOption("cloud");
      await expect
        .poll(async () => (await current()).preferredProvider)
        .toBe("cloud");
      await page.reload();
      await page
        .getByRole("navigation")
        .getByRole("button", { name: "Studio World", exact: true })
        .click();
      await page
        .getByRole("button", { name: `Inspect ${instance.id}`, exact: true })
        .click();
      await expect(picker).toHaveValue("cloud");
      await expect(picker.locator('option[value="cloud"]')).toContainText(
        gateway.subscriptionModel,
      );
    }
    expect((await (await request.get("/api/state")).json()).tasks).toEqual(
      before.tasks,
    );
  } finally {
    await request.post(`/api/org/instances/${instance.id}/remove`, {
      data: {},
    });
  }
});

test("manager inspector explains its local fallback preference and Connectors shows the enabled policy", async ({
  page,
  request,
}) => {
  const status = await (await request.get("/api/opencode")).json();
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Inspect studio_manager", exact: true })
    .click();
  await expect(
    page.getByText("Project Manager routing model", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("combobox", { name: "Agent model" })
      .locator('option[value="cloud"]'),
  ).toContainText("Codex routing");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Connectors", exact: true })
    .click();
  const toggle = page.getByRole("checkbox", {
    name: "Use Ollama when the free manager is rate limited",
    exact: true,
  });
  await expect(toggle).toBeEnabled();
  if (status.managerLocalFallback) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
});
