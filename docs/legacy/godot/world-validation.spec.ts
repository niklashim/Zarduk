import { test, expect } from "@playwright/test";

// Historical engine-specific scenario; excluded from the general workspace suite.
test("a real local task moves its Dev, streams events and links real Godot QA", async ({
  page,
  request,
}) => {
  const settings = await (await request.get("/api/settings")).json();
  const runBudget = Math.min(
    3600000,
    Math.max(1000, settings.taskTimeoutMs || 600000),
  );
  test.setTimeout(runBudget + 150000);
  const health = await (await request.get("/api/health")).json();
  test.skip(
    health.godot?.status !== "available",
    "Native Godot bridge is not configured; real QA cannot be claimed.",
  );
  const filename = `v3_world_smoke_${Date.now()}.gd`;
  const proposed = await request.post("/api/plans", {
    data: {
      projectId: "workspace",
      request: `Propose exactly two LOCAL tasks: create ${filename}, a tiny Godot Node welcome script, then use dev_qa to validate the Godot project. The second task depends on the first. No cloud or external generation.`,
    },
    timeout: 95000,
  });
  expect(proposed.status()).toBe(201);
  const plan = await proposed.json();
  expect(plan.items.length).toBeGreaterThanOrEqual(2);
  // Owner review narrows the model's proposal to a disposable file and real QA.
  const items = [
    {
      title: `V3 World live local verification · ${filename}`,
      prompt: `Create exactly one new file ${filename} containing a Godot 4 Node script with a _ready() function that prints "V3 studio verified". Preserve every existing file and AGENTS.md. Use write/edit tools only.`,
      provider: "local",
      agentId: "dev_gameplay",
      executionTool: "opencode",
      dependencies: [],
      priority: 60,
      risk: "high",
      reason: "Reviewed isolated smoke task with checkpoint",
    },
    {
      title: "V3 plan Godot QA",
      prompt:
        "Run real isolated Godot import/parse validation after the coding task.",
      provider: "local",
      agentId: "dev_qa",
      executionTool: "godot",
      dependencies: [0],
      priority: 100,
      risk: "low",
      reason: "Real dependency-linked engine check",
    },
  ];
  expect(
    (
      await request.post(`/api/plans/${plan.id}/edit`, { data: { items } })
    ).status(),
  ).toBe(200);
  const activated = await request.post(`/api/plans/${plan.id}/activate`, {
    data: {
      approveLocalEdits: true,
      approveRiskyEdits: true,
      validateAfter: false,
    },
  });
  expect(activated.status()).toBe(201);
  const activatedPlan = await activated.json();
  const task = await (
    await request.get(`/api/tasks/${activatedPlan.taskIds[0]}`)
  ).json();
  const qaId = activatedPlan.taskIds[1];
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  const actor = page.locator('[data-dev="dev_gameplay"]');
  await expect(actor).toHaveAttribute("data-target-x", "1050", {
    timeout: 30000,
  });
  await expect
    .poll(() => actor.getAttribute("data-state"), { timeout: 30000 })
    .toMatch(/connecting|running/);
  await page
    .getByRole("button", { name: "Inspect dev_gameplay", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Studio World inspector",
      exact: true,
    }),
  ).toContainText(task.id);
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page.screenshot({
    path: "test-results/studio-world-running.png",
    fullPage: true,
  });
  await expect
    .poll(
      async () => {
        const row = await (await request.get(`/api/tasks/${task.id}`)).json();
        return row.state;
      },
      { timeout: runBudget + 10000, intervals: [1000, 2000, 3000] },
    )
    .toBe("completed");
  const finished = await (await request.get(`/api/tasks/${task.id}`)).json();
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/tasks/${qaId}`)).json()).state,
      { timeout: 30000 },
    )
    .toBe("completed");
  const qa = await (await request.get(`/api/tasks/${qaId}`)).json();
  expect(qa.validation.state).toBe("completed");
  expect(qa.dependencies).toEqual([task.id]);
  expect(finished.checkpointRef).toContain("refs/studio/checkpoints/");
  expect(
    finished.changes.some((f: { path: string }) => f.path === filename),
  ).toBe(true);
  expect(
    finished.diffs.some(
      (f: { path: string; patch: string }) =>
        f.path === filename && f.patch.includes("V3 studio verified"),
    ),
  ).toBe(true);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: task.title,
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  const after = await (await request.get(`/api/tasks/${task.id}`)).json();
  expect(after.state).toBe("completed");
});
