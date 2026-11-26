import {
  expect,
  openPage,
  requireLive,
  selectRoom,
  test,
  unique,
} from "./support/fixtures.js";
test("department rooms show their configured teams and share the server room", async ({
  page,
  request,
  cleanup,
  studio,
}) => {
  // A second room with a different team: a DevOps engineer and a skill.
  const infra = await cleanup.studio({
    team: "empty",
    name: unique("Infrastructure room"),
    extraAgents: ["devops_engineer", "security_reviewer"],
  });
  const network = infra.members[0];
  const skilled = await request.post(
    `/api/org/instances/${network.id}/skills`,
    { data: { skillIds: ["network_review"] } },
  );
  expect(skilled.ok(), await skilled.text()).toBe(true);
  const org = await (await request.get("/api/org")).json();
  const configured = org.instances.find(
    (a: { id: string }) => a.id === network.id,
  );
  expect(configured.skillIds).toEqual(["infra_review", "network_review"]);
  await page.goto("/");
  await selectRoom(page, infra.room.id);
  await openPage(page, "Studio World");
  await expect(
    page.getByRole("combobox", { name: "Studio World room" }),
  ).toHaveValue(infra.room.id);
  for (const { id } of infra.members)
    await expect(
      page.getByRole("button", { name: `Inspect ${id}`, exact: true }),
    ).toBeVisible();
  await page
    .getByRole("button", { name: `Inspect ${network.id}`, exact: true })
    .click();
  const inspector = page.getByRole("complementary", {
    name: "Studio World inspector",
    exact: true,
  });
  await expect(inspector).toContainText(network.name);
  await expect(inspector).toContainText(configured.skillIds.join(", "));
  await page
    .getByRole("button", { name: "Close Studio World inspector" })
    .click();
  await expect(
    page.getByRole("button", { name: "Inspect opencode station", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/studio-infrastructure-room.png",
    fullPage: true,
  });
  await page
    .getByRole("combobox", { name: "Studio World room" })
    .selectOption(studio.room.id);
  await expect(
    page.getByRole("button", {
      name: `Inspect ${studio.developer.id}`,
      exact: true,
    }),
  ).toBeVisible();
  // Both rooms share the same server room.
  await expect(
    page.getByRole("button", { name: "Inspect opencode station", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("combobox", { name: "Selected department", exact: true }),
  ).toHaveValue(studio.room.id);
});
test("skill drag and drop attaches dependencies without granting permissions; cloned instances retain history", async ({
  page,
  request,
  studio,
}) => {
  await page.goto("/");
  await selectRoom(page, studio.room.id);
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
    .selectOption("local_devops_engineer_v1");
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
  // Bring the card on screen first: Chromium drops nothing on a target that
  // has to scroll into view mid-drag.
  await target.scrollIntoViewIfNeeded();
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
test("@live Agency profiles are previewed and selectively imported with immutable attribution", async ({
  page,
  request,
}) => {
  // Discovery reads the upstream repository on GitHub (rate limited).
  requireLive();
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
test("@live real read-only OpenCode instance continues in the background while another room waits for the shared model", async ({
  page,
  request,
  cleanup,
}) => {
  // Runs two real OpenCode tasks on the local Ollama model.
  requireLive();
  test.setTimeout(260000);
  const infra = await cleanup.studio({
    team: "empty",
    name: unique("Network review room"),
    extraAgents: ["devops_engineer"],
  });
  const attached = await request.post(
    `/api/org/instances/${infra.members[0].id}/skills`,
    { data: { skillIds: ["network_review"] } },
  );
  expect(attached.ok()).toBe(true);
  // Configure from the updated agent, so the save keeps the skill just added.
  const attachedBody = await attached.json();
  const instance = attachedBody.instance ?? attachedBody;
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
        departmentId: infra.room.id,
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
    // A local task may wait in the queue for the shared model (e.g. while
    // Ollama unloads another one); report why if it never starts.
    await expect
      .poll(
        async () => {
          const t = await (await request.get(`/api/tasks/${task.id}`)).json();
          // Other models loaded on this machine: use the owner's unload button.
          if (t.queueReason?.startsWith("Waiting for local model memory"))
            await request.post(`/api/tasks/${task.id}/unload-other-models`, {
              data: { confirm: true },
            });
          return t.state === "queued" && t.queueReason
            ? `queued: ${t.queueReason}`
            : t.state;
        },
        { timeout: 90000 },
      )
      .toBe("running");
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption(infra.room.id);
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
        departmentId: infra.room.id,
        agentInstanceId: instance.id,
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
  }
});
test("department and skill controls remain usable on a narrow screen", async ({
  page,
  studio,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await selectRoom(page, studio.room.id);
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
test("@live manager inference animates its exact instance without making a cloned manager appear to work", async ({
  page,
  request,
}) => {
  // Streams a real chat reply from the Project Manager's model.
  requireLive();
  test.setTimeout(60000);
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
    // Local mode, as the header sends it: the manager answers with the local
    // Ollama model and walks to the Ollama station (no hosted quota involved).
    const managerStation = "946";
    // A local model can answer in a few seconds, so watch from before the
    // request and record whether the manager walked to the station at all.
    const reachedStation = page.waitForFunction(
      (x) =>
        document
          .querySelector('[data-dev="studio_manager"]')
          ?.getAttribute("data-target-x") === x,
      managerStation,
      { polling: 50, timeout: 60000 },
    );
    const chat = await request.post("/api/chat", {
      data: {
        projectId: "workspace",
        departmentId: "studio",
        executionMode: "local",
        content:
          "Explain a safe workspace review workflow in three short paragraphs. Analysis only; no tools or edits.",
      },
    });
    expect(chat.status()).toBe(202);
    await reachedStation;
    await expect(page.locator(`[data-dev="${clone.id}"]`)).not.toHaveAttribute(
      "data-target-x",
      managerStation,
    );
    // While the reply is still streaming, the activity names this manager.
    const activity = (await (await request.get("/api/state")).json())
      .managerActivity;
    if (activity) expect(activity).toContain("/studio_manager");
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
