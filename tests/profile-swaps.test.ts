import { afterEach, beforeEach, expect, it } from "vitest";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  organization,
  seedOrganization,
} from "../apps/server/src/organization.js";
import { installAgencyLibrary } from "../apps/server/src/bundled-agency.js";
import { swapTarget } from "../packages/shared/src/profile-swaps.js";
import { localAgentTemplateId } from "../packages/shared/src/local-agents.js";

let store: Store;
beforeEach(() => {
  config.projects = [
    { id: "workspace", name: "Workspace", path: "/tmp/zarduk-swap" },
  ];
  config.legacyGodot = false;
  store = new Store(":memory:");
  seedOrganization(store);
  installAgencyLibrary(store);
});
afterEach(() => store.close());

const library = (path: string) =>
  organization(store).templates.find(
    (t) => t.source?.path === path && !t.retired,
  )!;

it("swaps large library profiles for their compact local editions and back", () => {
  const templates = organization(store).templates;
  const frontend = library("engineering/engineering-frontend-developer.md");
  const local = swapTarget(frontend, "local", templates)!;
  expect(local.id).toBe(localAgentTemplateId("frontend_developer"));
  // …and the compact edition maps back to the same full profile.
  expect(swapTarget(local, "cloud", templates)?.id).toBe(frontend.id);
  // Already right for the direction: no suggestion.
  expect(swapTarget(local, "local", templates)).toBeUndefined();
  expect(swapTarget(frontend, "cloud", templates)).toBeUndefined();
});

it("falls back to the category's compact agent and keeps coordinators as coordinators", () => {
  const templates = organization(store).templates;
  const data = library("engineering/engineering-data-engineer.md");
  expect(swapTarget(data, "local", templates)?.id).toBe(
    localAgentTemplateId("developer"),
  );
  // Small library profiles already suit local models.
  const reviewer = library("engineering/engineering-code-reviewer.md");
  expect(swapTarget(reviewer, "local", templates)).toBeUndefined();
  const pm = templates.find(
    (t) =>
      t.source?.path === "project-management/project-manager-senior.md" &&
      t.baseRole === "dev_manager" &&
      !t.retired,
  );
  const localPm = templates.find(
    (t) => t.id === localAgentTemplateId("project_manager"),
  )!;
  if (pm) expect(swapTarget(localPm, "cloud", templates)?.id).toBe(pm.id);
  expect(
    swapTarget(localPm, "cloud", templates)?.baseRole ?? "dev_manager",
  ).toBe("dev_manager");
});

it("swaps a library agent to its compact edition through the API, and back", async () => {
  const { createApp } = await import("../apps/server/src/app.js");
  const { TaskManager } = await import("../apps/server/src/tasks.js");
  const manager = new TaskManager(store);
  const { app, close } = createApp(store, manager);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.on("listening", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (p: string, body: unknown) =>
    fetch(base + p, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const org = organization(store);
    const local = (key: string) => localAgentTemplateId(key);
    // A large library profile added to a room swaps to its compact edition.
    const frontend = library("engineering/engineering-frontend-developer.md");
    const room = org.departments.find((d) => !d.disabled)!;
    const added = await post("/org/instances", {
      templateId: frontend.id,
      departmentId: room.id,
      name: "Frontend Developer",
      preferredProvider: "local",
    });
    expect(added.status).toBe(201);
    const { instance } = await added.json();
    const toLocal = await post(`/org/instances/${instance.id}/swap-profile`, {
      templateId: local("frontend_developer"),
    });
    expect(toLocal.status, await toLocal.clone().text()).toBe(200);
    expect(
      organization(store).instances.find((a) => a.id === instance.id)!
        .templateId,
    ).toBe(local("frontend_developer"));
    const back = await post(`/org/instances/${instance.id}/swap-profile`, {
      templateId: frontend.id,
    });
    expect(back.status, await back.clone().text()).toBe(200);
    // Anything that isn't a computed counterpart is refused.
    const bogus = await post(`/org/instances/${instance.id}/swap-profile`, {
      templateId: local("security_reviewer"),
    });
    expect(bogus.status).toBe(409);
  } finally {
    close();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
