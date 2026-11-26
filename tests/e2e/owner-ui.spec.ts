import { test, expect } from "@playwright/test";

test("Zarduk branding removes OS decorations and Codex shows real connection metadata", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Zarduk");
  await expect(
    page.getByRole("heading", { name: "Zarduk", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".traffic")).toHaveCount(0);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  const status = await (await request.get("/api/codex")).json();
  const regionName =
    status.adapter === "opencode" ? "OpenCode connection" : "Codex connection";
  const panel = page.getByRole("region", {
    name: regionName,
    exact: true,
  });

  await expect(
    panel.getByRole("button", {
      name:
        status.adapter === "opencode"
          ? "Check OpenCode connection"
          : "Check Codex connection",
    }),
  ).toBeEnabled({ timeout: 20000 });
  expect(status.automaticallyRuns).toBe(false);
  expect(status.executionVerified).toBe(false);
  const expected =
    status.adapter === "opencode"
      ? status.host?.authentication?.status === "authenticated"
        ? "Connected"
        : "Sign-in required in OpenCode"
      : status.host?.authentication?.status === "authenticated"
        ? `Signed in · ${status.host.authentication.method}`
        : status.error || "Not verified";
  await expect(panel).toContainText(expected);
  if (
    status.adapter === "opencode" &&
    status.host?.authentication?.status === "authenticated"
  ) {
    const gateway = await (await request.get("/api/opencode")).json();
    expect(gateway.subscriptionModel).toMatch(/^openai\/gpt-[\d.]+-sol$/);
    await expect(panel).toContainText(gateway.subscriptionModel);
  }
  await page.screenshot({
    path: "test-results/zarduk-codex-connection.png",
    fullPage: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Inspect opencode station", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: regionName, exact: true }),
  ).toContainText(expected, { timeout: 20000 });
});

test("agent Markdown can be reviewed, approved, rejected and rolled back without changing its shared template", async ({
  page,
  request,
}) => {
  // Full review/reject/rollback/reload plus large-catalog responses and screenshots.
  test.setTimeout(60000);
  const org = await (await request.get("/api/org")).json();
  const original = org.instances.find(
    (a: { id: string }) => a.id === "infra_network",
  );
  const created = await request.post("/api/org/instances", {
    data: {
      templateId: original.templateId,
      departmentId: "infra",
      name: `Instruction editor check ${Date.now()}`,
    },
  });
  expect(created.ok()).toBe(true);
  const { instance } = await created.json();
  try {
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption("infra");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Agents", exact: true })
      .click();
    await page
      .locator(`[data-agent-instance="${instance.id}"]`)
      .getByRole("button", { name: `Configure ${instance.name}`, exact: true })
      .click();
    const editor = page.getByRole("region", {
      name: "Agent Markdown instructions",
      exact: true,
    });
    const markdown = editor.getByRole("textbox", {
      name: "Agent Markdown",
      exact: true,
    });
    await expect(markdown).not.toHaveValue("");
    await expect(
      page.getByRole("heading", { name: "Specialists", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".org-roster")).toHaveJSProperty("open", false);
    const before = await markdown.inputValue();
    const updated =
      "# Network Analyst\n\nBegin reports with ZARDUK REVIEW. State assumptions before recommendations. Read-only analysis only.";
    await markdown.fill(updated);
    await editor
      .getByLabel("Reason for this revision")
      .fill("Verify owner instruction editing");
    await editor
      .getByRole("button", { name: "Preview & propose revision" })
      .click();
    const review = editor.getByRole("region", {
      name: "Review instruction revision",
    });
    await expect(review.getByLabel("Instruction diff")).toContainText(
      "+Begin reports with ZARDUK REVIEW",
    );
    const pending = await (
      await request.get(`/api/org/instances/${instance.id}/instructions`)
    ).json();
    expect(pending.markdown).toBe(before);
    await page.screenshot({
      path: "test-results/zarduk-instruction-review.png",
      fullPage: true,
    });
    await review
      .getByRole("button", { name: "Approve instruction revision" })
      .click();
    await expect(editor.getByRole("status")).toContainText(
      "Instructions approved",
    );
    const approved = await (
      await request.get(`/api/org/instances/${instance.id}/instructions`)
    ).json();
    expect(approved.markdown).toBe(updated);
    expect(approved.history[0].decidedBy).toBe("local_owner");
    const after = await (await request.get("/api/org")).json();
    expect(
      after.instances.find((a: { id: string }) => a.id === original.id)
        .templateId,
    ).toBe(original.templateId);
    expect(
      after.instances.find((a: { id: string }) => a.id === instance.id)
        .permissions,
    ).toEqual(instance.permissions);
    await markdown.fill("# Rejected draft\nDo not use this text.");
    await editor
      .getByLabel("Reason for this revision")
      .fill("Verify rejection");
    await editor
      .getByRole("button", { name: "Preview & propose revision" })
      .click();
    await editor
      .getByRole("button", { name: "Reject revision", exact: true })
      .click();
    await expect(markdown).toHaveValue(updated);
    await editor.getByText(/^Revision history \(/).click();
    await editor
      .getByRole("button", { name: "Propose rollback", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Approve instruction revision" })
      .click();
    await expect(markdown).toHaveValue(before);
    await page.reload();
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Agents", exact: true })
      .click();
    await page
      .locator(`[data-agent-instance="${instance.id}"]`)
      .getByRole("button", { name: `Configure ${instance.name}`, exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: "Agent Markdown", exact: true }),
    ).toHaveValue(before);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: "test-results/zarduk-instruction-mobile.png",
      fullPage: true,
    });
  } finally {
    expect(
      (
        await request.post(`/api/org/instances/${instance.id}/remove`, {
          data: {},
        })
      ).ok(),
    ).toBe(true);
  }
});

test("clicking a waiting World agent shows the exact approval request and supports rejection", async ({
  page,
  request,
}) => {
  const team = await (await request.get("/api/org")).json();
  const org = await (await request.get("/api/org")).json();
  const room = org.departments.find((d: { id: string }) => d.id === "infra");
  const created = await request.post("/api/org/instances", {
    data: {
      templateId: team.instances.find((a: any) => a.id === "infra_network")
        .templateId,
      departmentId: "infra",
      name: `Approval inspector check ${Date.now()}`,
    },
  });
  const { instance } = await created.json();
  let taskId: string | undefined;
  try {
    const proposed = await request.post("/api/org/tasks", {
      data: {
        projectId: room.projectId,
        departmentId: "infra",
        agentInstanceId: instance.id,
        title: "Review cross-service network architecture",
        prompt:
          "Review a complex multi-service network design in read-only mode. Report a proposal without making any changes.",
        provider: "cloud",
      },
    });
    expect(proposed.status()).toBe(201);
    const task = await proposed.json();
    taskId = task.id;
    expect(task.state).toBe("awaiting_approval");
    expect(task.startedAt).toBeNull();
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
    const approval = page.getByRole("region", {
      name: "Pending approval request",
    });
    await expect(approval).toBeVisible();
    await expect(approval).toContainText("Cloud execution approval");
    await expect(approval).toContainText(task.title);
    await expect(approval).toContainText(task.prompt);
    await expect(approval).toContainText(
      task.assignment.readOnly
        ? "Read-only scope"
        : task.assignment.permissions.tools === "project"
          ? "Project tools · files, terminal, internet"
          : "Workspace edits",
    );
    await expect(
      approval.getByText("Manual Terminal handoff instead", { exact: true }),
    ).toBeVisible();
    await expect(
      approval.getByRole("button", { name: "Approve & prepare Codex handoff" }),
    ).not.toBeVisible();
    const bounds = await approval.boundingBox();
    expect(bounds!.y).toBeLessThan(250);
    await page.screenshot({
      path: "test-results/zarduk-world-approval.png",
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Edit instructions & skills", exact: true })
      .click();
    const library = page.getByRole("dialog", {
      name: "Studio team and skill library",
    });
    await expect(
      library.getByRole("textbox", { name: "Agent Markdown", exact: true }),
    ).toBeVisible();
    await expect(
      library.getByRole("heading", {
        name: `${instance.name} · configuration`,
        exact: true,
      }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await approval
      .getByRole("button", { name: "Reject proposed work" })
      .click();
    await expect(approval).toHaveCount(0);
    const rejected = await (await request.get(`/api/tasks/${task.id}`)).json();
    expect(rejected.state).toBe("cancelled");
    expect(rejected.approvalDecision).toBe("rejected");
    expect(rejected.startedAt).toBeNull();
    expect(rejected.pid).toBeNull();
  } finally {
    if (taskId) {
      await request.post(`/api/tasks/${taskId}/cancel`, { data: {} });
      await request.post("/api/tasks/history/clear", {
        data: { taskIds: [taskId] },
      });
    }
    expect(
      (
        await request.post(`/api/org/instances/${instance.id}/remove`, {
          data: {},
        })
      ).ok(),
    ).toBe(true);
  }
});
