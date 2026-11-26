import { test, expect } from "@playwright/test";
test("department rooms show their configured teams and share the server room", async ({
  page,
  request,
}) => {
  const org = await (await request.get("/api/org")).json();
  const network = org.instances.find(
    (a: { id: string }) => a.id === "infra_network",
  );
  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption("infra");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Studio World room" }),
  ).toHaveValue("infra");
  for (const id of [
    "infra_manager",
    "infra_devops",
    "infra_network",
    "infra_security",
    "infra_sre",
    "infra_platform",
    "infra_architect",
  ])
    await expect(
      page.getByRole("button", { name: `Inspect ${id}`, exact: true }),
    ).toBeVisible();
  await page
    .getByRole("button", { name: "Inspect infra_network", exact: true })
    .click();
  const inspector = page.getByRole("complementary", {
    name: "Studio World inspector",
    exact: true,
  });
  await expect(inspector).toContainText(network.name);
  await expect(inspector).toContainText(
    network.skillIds.join(", ") || "None assigned",
  );
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await page.screenshot({
    path: "test-results/studio-infrastructure-room.png",
    fullPage: true,
  });
  await page
    .getByRole("combobox", { name: "Studio World room" })
    .selectOption("studio");
  await expect(
    page.getByRole("button", { name: "Inspect studio_engineer", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("combobox", { name: "Selected department", exact: true }),
  ).toHaveValue("studio");
});
test("skill drag and drop attaches dependencies without granting permissions; cloned instances retain history", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption("infra");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Agents", exact: true })
    .click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  await page
    .getByText("Rooms, skills & advanced configuration", { exact: true })
    .click();
  await page.getByText("Add an agent", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "New instance template" })
    .selectOption(
      (await (await request.get("/api/org")).json()).instances.find(
        (a: any) => a.id === "infra_network",
      ).templateId,
    );
  const name = `Network apprentice ${Date.now()}`;
  await page.getByRole("textbox", { name: "New instance name" }).fill(name);
  await page.getByRole("button", { name: "Create agent" }).click();
  await expect(
    page.getByRole("heading", { name: `${name} · configuration`, exact: true }),
  ).toBeVisible();
  await page.locator(".org-roster > summary").click();
  const org = await (await request.get("/api/org")).json(),
    agent = org.instances.find((a: { name: string }) => a.name === name);
  const target = page.locator(`[data-agent-instance="${agent.id}"]`);
  await page
    .getByRole("textbox", { name: "Search skills" })
    .fill("Network Architecture");
  await page.locator('[data-skill="network_review"]').dragTo(target);
  await expect
    .poll(async () => {
      const o = await (await request.get("/api/org")).json();
      return o.instances.find((a: { id: string }) => a.id === agent.id)
        .skillIds;
    })
    .toEqual(["infra_review", "network_review"]);
  const updated = await (await request.get("/api/org")).json();
  expect(
    updated.instances.find((a: { id: string }) => a.id === agent.id)
      .permissions,
  ).toEqual(agent.permissions);
  await expect(
    page.getByRole("region", { name: "Agent instance configuration" }),
  ).toContainText("No SSH");
  await page
    .getByRole("textbox", { name: "Search skills" })
    .fill("SSH Integration");
  await page
    .locator('[data-skill="ssh_review_only"]')
    .getByRole("button", { name: "Assign to selected agent" })
    .click();
  await expect(
    page.getByRole("region", { name: "Agent instance configuration" }),
  ).toContainText("no configured executable integration");
  await page.screenshot({
    path: "test-results/studio-skill-library.png",
    fullPage: true,
  });
  await page.getByText("Instance actions", { exact: true }).click();
  await page
    .getByRole("button", { name: "Archive instance", exact: true })
    .click();
  await expect(target).toHaveCount(0);
});
test("Agency profiles are previewed and selectively imported with immutable attribution", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Agents", exact: true })
    .click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Settings & Connectors", exact: true })
    .click();
  await page
    .getByText("Rooms, skills & advanced configuration", { exact: true })
    .click();
  await page
    .getByRole("button", { name: "Template library", exact: true })
    .click();
  await page.getByText("Agency source & updates", { exact: true }).click();
  await page.getByRole("button", { name: "Discover Agency profiles" }).click();
  await expect(
    page.getByRole("textbox", { name: "Search Agency profiles" }),
  ).toBeVisible({ timeout: 20000 });
  await page
    .getByRole("textbox", { name: "Search Agency profiles" })
    .fill("engineering-devops-automator");
  await page.locator(".org-profile-button").click();
  const preview = page.getByRole("region", { name: "Agency profile preview" });
  await expect(preview).toContainText("DevOps Automator", { timeout: 20000 });
  await expect(preview).toContainText("Untrusted instruction-only");
  await preview.locator("summary").click();
  await expect(preview).toContainText(
    "Copyright (c) 2025 AgentLand Contributors",
  );
  await preview
    .getByRole("button", { name: "Import this template version only" })
    .click();
  await expect
    .poll(async () => {
      const org = await (await request.get("/api/org")).json();
      return org.templates.some(
        (t: { source?: { path: string } }) =>
          t.source?.path === "engineering/engineering-devops-automator.md",
      );
    })
    .toBe(true);
  const org = await (await request.get("/api/org")).json();
  const imported = org.templates.find(
    (t: { source?: { path: string } }) =>
      t.source?.path === "engineering/engineering-devops-automator.md",
  );
  expect(imported.source.revision).toMatch(/^[a-f0-9]{40}$/);
  expect(imported.readOnly).toBe(true);
  expect(imported.source.licenseText).toContain("MIT License");
});
test("real read-only OpenCode instance continues in the background while another room waits for the shared model", async ({
  page,
  request,
}) => {
  test.setTimeout(260000);
  const cloned = await request.post("/api/org/instances/infra_network/clone", {
    data: { name: `Local network review ${Date.now()}` },
  });
  expect(cloned.status()).toBe(201);
  const instance = (await cloned.json()).instance;
  const ownedTasks: string[] = [];
  try {
    const configured = await request.post(
      `/api/org/instances/${instance.id}/configure`,
      {
        data: {
          instance: {
            ...instance,
            executionTool: "opencode",
            preferredProvider: "local",
            permissions: {
              ...instance.permissions,
              workspace: "read",
              tools: "restricted",
            },
          },
        },
      },
    );
    expect(configured.status()).toBe(200);
    const r = await request.post("/api/org/tasks", {
      data: {
        projectId: "workspace",
        departmentId: "infra",
        agentInstanceId: instance.id,
        title: `Department live review ${Date.now()}`,
        prompt:
          "Read /workspaces/main/README.md and report its actual purpose in two short sentences. This is a read-only check. Use read tools only. No workspace writes.",
        provider: "local",
        executionMode: "local",
      },
    });
    expect(r.status()).toBe(201);
    const task = await r.json();
    ownedTasks.push(task.id);
    await expect
      .poll(
        async () =>
          (await (await request.get(`/api/tasks/${task.id}`)).json()).state,
        { timeout: 25000 },
      )
      .toBe("running");
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption("infra");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio World", exact: true })
      .click();
    await expect(page.locator(`[data-dev="${instance.id}"]`)).toHaveAttribute(
      "data-target-x",
      "1146",
    );
    const queued = await request.post("/api/org/tasks", {
      data: {
        projectId: "workspace",
        departmentId: "studio",
        agentInstanceId: "studio_manager",
        checkpoint: true,
        title: `Shared model analysis ${Date.now()}`,
        prompt:
          "Describe a safe workspace review in one short sentence. Read-only analysis.",
        provider: "local",
        executionMode: "local",
      },
    });
    expect(queued.status()).toBe(201);
    const waiting = await queued.json();
    ownedTasks.push(waiting.id);
    expect(waiting.state).toBe("queued");
    await page
      .getByRole("combobox", { name: "Studio World room" })
      .selectOption("studio");
    expect(
      (await (await request.get(`/api/tasks/${task.id}`)).json()).state,
    ).toMatch(/running|completed/);
    await expect(
      page.getByRole("combobox", { name: "Studio World room" }),
    ).toHaveValue("studio");
    await page.screenshot({
      path: "test-results/studio-background-delegation.png",
      fullPage: true,
    });
    await expect
      .poll(
        async () =>
          (await (await request.get(`/api/tasks/${task.id}`)).json()).state,
        { timeout: 200000, intervals: [1000, 2000, 3000] },
      )
      .toBe("completed");
    await expect
      .poll(
        async () =>
          (await (await request.get(`/api/tasks/${waiting.id}`)).json()).state,
        { timeout: 30000 },
      )
      .toBe("completed");
    const finished = await (await request.get(`/api/tasks/${task.id}`)).json();
    expect(finished.changes).toEqual([]);
    expect(finished.assignment.readOnly).toBe(true);
    expect(finished.assignment.skillIds).toContain("network_review");
    expect(finished.usage?.source).toBe("opencode");
    const cloud = await request.post("/api/org/tasks", {
      data: {
        projectId: "workspace",
        departmentId: "infra",
        agentInstanceId: "infra_network",
        title: "Department cloud gate verification",
        prompt: "Repair a complex multi-file network system",
        provider: "local",
      },
    });
    expect(cloud.status()).toBe(201);
    const pending = await cloud.json();
    ownedTasks.push(pending.id);
    expect(pending).toMatchObject({
      state: "awaiting_approval",
      provider: "cloud",
      pid: null,
    });
    expect(
      (
        await request.post(`/api/tasks/${pending.id}/approve`, {
          data: { approved: false },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await request.post(`/api/tasks/${pending.id}/reject`, {
          data: { reject: true },
        })
      ).status(),
    ).toBe(200);

    await request.post("/api/tasks/history/clear", {
      data: { taskIds: [task.id, waiting.id, pending.id] },
    });
    expect(
      (await (await request.get(`/api/tasks/${task.id}`)).json()).state,
    ).toBe("completed");
  } finally {
    for (const id of ownedTasks) {
      const task = await (await request.get(`/api/tasks/${id}`)).json();
      if (
        !["completed", "failed", "cancelled", "interrupted"].includes(
          task.state,
        )
      )
        await request.post(`/api/tasks/${id}/cancel`, { data: {} });
    }
    if (ownedTasks.length)
      await request.post("/api/tasks/history/clear", {
        data: { taskIds: ownedTasks },
      });
    await request.post(`/api/org/instances/${instance.id}/remove`, {
      data: {},
    });
  }
});
test("department and skill controls remain usable on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Selected department", exact: true })
    .selectOption("infra");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Studio World", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Agent library", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Studio team and skill library" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Search agent templates" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Team & skills", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Search skills" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/studio-departments-phone.png",
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Studio team and skill library" }),
  ).toHaveCount(0);
});
test("manager inference animates its exact instance without making a cloned manager appear to work", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const selectedManager = await (await request.get("/api/opencode")).json();
  test.skip(
    selectedManager.backend === "opencode-v2" &&
      selectedManager.managerModel !== "local" &&
      !selectedManager.managerLocalFallback &&
      selectedManager.managerCooldown?.until > Date.now(),
    "Free manager is rate limited; no provider substitution",
  );
  const result = await request.post("/api/org/instances/studio_manager/clone", {
    data: { name: `Manager observer ${Date.now()}` },
  });
  expect(result.status()).toBe(201);
  const clone = (await result.json()).instance;
  try {
    await page.goto("/");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Studio World", exact: true })
      .click();
    await expect(page.locator(`[data-dev="${clone.id}"]`)).toBeVisible();
    const chat = await request.post("/api/chat", {
      data: {
        projectId: "workspace",
        departmentId: "studio",
        content:
          "Explain a safe workspace review workflow in three short paragraphs. Analysis only; no tools or edits.",
      },
    });
    expect(chat.status()).toBe(202);
    const backend = await (await request.get("/api/opencode")).json();
    const localManager =
      backend.managerModel === "local" ||
      (backend.managerLocalFallback &&
        backend.managerCooldown?.until > Date.now());
    const managerStation =
      backend.backend === "opencode-v2" && !localManager ? "1146" : "946";
    await expect(page.locator('[data-dev="studio_manager"]')).toHaveAttribute(
      "data-target-x",
      managerStation,
      { timeout: 15000 },
    );
    await expect(page.locator(`[data-dev="${clone.id}"]`)).not.toHaveAttribute(
      "data-target-x",
      managerStation,
    );
    expect(
      (await (await request.get("/api/state")).json()).managerActivity,
    ).toContain("/studio_manager");
    await page.screenshot({
      path: "test-results/studio-manager-instance-ownership.png",
      fullPage: true,
    });
  } finally {
    await request.post("/api/chat/stop", { data: { projectId: "workspace" } });
    await expect
      .poll(
        async () => {
          const s = await (await request.get("/api/state")).json();
          return s.messages.some(
            (m: { state: string }) => m.state === "streaming",
          );
        },
        { timeout: 15000 },
      )
      .toBe(false);
    await request.post(`/api/org/instances/${clone.id}/remove`, { data: {} });
  }
});
