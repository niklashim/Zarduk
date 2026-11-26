import { expect, test } from "@playwright/test";
test("World model dropdown persists an agent local model without changing access or executing tasks", async ({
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
  const source = org.templates.find(
    (a: any) => a.name === "DevOps Automator" && !a.retired,
  );
  const response = await request.post("/api/org/instances", {
    data: {
      templateId: source.id,
      departmentId: "studio",
      name: `Model picker check ${Date.now()}`,
    },
  });
  expect(response.ok()).toBe(true);
  const { instance } = await response.json();
  try {
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption("studio");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio World", exact: true })
      .click();
    await page
      .getByRole("button", { name: `Inspect ${instance.id}`, exact: true })
      .click();
    const picker = page.getByRole("combobox", {
      name: "Agent local model",
      exact: true,
    });
    await picker.selectOption(health.ollama.model);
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
    await page.getByRole("radio", { name: "Cloud", exact: true }).click();
    await expect(
      page.getByText(/Cloud is selected in the header/),
    ).toBeVisible();
    await page.getByRole("radio", { name: "Local", exact: true }).click();
    await expect(picker).toHaveValue(health.ollama.model);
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
    page.getByRole("combobox", { name: "Agent local model" }),
  ).toBeVisible();
  await expect(
    page.getByText("Local is selected in the header."),
  ).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  await page.getByText("Legacy routing settings", { exact: true }).click();
  const toggle = page.getByRole("checkbox", {
    name: "Use Ollama when the free manager is rate limited",
    exact: true,
  });
  await expect(toggle).toBeEnabled();
  if (status.managerLocalFallback) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
});
