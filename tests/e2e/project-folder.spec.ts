import { expect, test } from "@playwright/test";

test("header opens an original project folder, authorizes its room and remembers selection without executing work", async ({
  page,
  request,
}) => {
  const id = `folder_check_${Date.now()}`;
  const before = await (await request.get("/api/state")).json();
  const created = await request.post("/api/org/departments", {
    data: { id, name: "Folder selection check", projectId: "workspace" },
  });
  expect(created.status()).toBe(201);
  let agentId: string | undefined, projectId: string | undefined;
  try {
    const response = await request.post("/api/org/instances", {
      data: {
        departmentId: id,
        templateId: before.organization.instances.find(
          (a: any) => a.id === "studio_engineer",
        ).templateId,
        name: "Folder selection engineer",
      },
    });
    expect(response.status()).toBe(201);
    agentId = (await response.json()).instance.id;
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Selected department", exact: true })
      .selectOption(id);
    await page
      .getByRole("combobox", { name: "Selected workspace", exact: true })
      .selectOption("__browse");
    const picker = page.getByRole("dialog", {
      name: "Open project folder",
      exact: true,
    });
    await expect(picker).toBeVisible();
    await picker
      .getByRole("button", { name: "📁 Zarduk", exact: true })
      .click();
    await picker
      .getByRole("button", { name: "📁 workspace", exact: true })
      .click();
    await page.screenshot({
      path: "test-results/project-folder-picker.png",
      fullPage: true,
    });
    await picker
      .getByRole("button", { name: "Use this folder", exact: true })
      .click();
    await expect(picker).toHaveCount(0);
    const state = await (await request.get("/api/state")).json();
    const room = state.organization.departments.find((d: any) => d.id === id);
    projectId = room.projectId;
    expect(projectId).not.toBe("workspace");
    expect(state.projects.find((p: any) => p.id === projectId).path).toBe(
      "/projects-root/Zarduk/workspace",
    );
    expect(room.executionAccess).toBe("project");
    const agent = state.organization.instances.find(
      (a: any) => a.id === agentId,
    );
    expect(agent.permissions).toMatchObject({
      workspace: "edit",
      tools: "project",
    });
    expect(agent.permissions.projectIds).toContain(projectId);
    expect(state.tasks.length).toBe(before.tasks.length);
    await expect(
      page.getByRole("combobox", { name: "Selected workspace", exact: true }),
    ).toHaveValue(projectId!);
    await expect(
      page.getByRole("combobox", { name: "Project tool access", exact: true }),
    ).toHaveValue("project");
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: "Selected workspace", exact: true }),
    ).toHaveValue(projectId!);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Agents", exact: true })
      .click();
    await expect(
      page.locator(`[data-agent-instance="${agentId}"]`),
    ).toBeVisible();
  } finally {
    if (agentId)
      await request.post(`/api/org/instances/${agentId}/remove`, { data: {} });
    await request.post(`/api/org/departments/${id}`, {
      data: { disabled: true },
    });
    if (projectId && !before.projects.some((p: any) => p.id === projectId)) {
      const archived = await request.post(
        `/api/projects/${projectId}/archive`,
        { data: {} },
      );
      expect(archived.ok()).toBe(true);
    }
  }
});
