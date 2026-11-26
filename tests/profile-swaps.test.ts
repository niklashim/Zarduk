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
