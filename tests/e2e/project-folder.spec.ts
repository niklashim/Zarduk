import { expect, test } from "./support/fixtures.js";

// A folder below PROJECTS_ROOT to open. scripts/e2e-isolated.mjs creates
// sample-project/app; against another stack set E2E_PROJECT_FOLDER.
const folder = (process.env.E2E_PROJECT_FOLDER || "sample-project/app").split(
  "/",
);

test("header opens an original project folder, authorizes its room and remembers selection without executing work", async ({
  page,
  request,
  cleanup,
}) => {
  const id = `folder_check_${Date.now()}`;
  const before = await (await request.get("/api/state")).json();
  const created = await request.post("/api/org/departments", {
    data: { id, name: "Folder selection check", projectId: "workspace" },
  });
  expect(created.status()).toBe(201);
  cleanup.room(id);
  let agentId: string | undefined, projectId: string | undefined;
  try {
    const response = await request.post("/api/org/instances", {
      data: {
        departmentId: id,
        templateId: "local_developer_v1",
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
    for (const name of folder)
      await picker
        .getByRole("button", { name: `📁 ${name}`, exact: true })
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
      `/projects-root/${folder.join("/")}`,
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
