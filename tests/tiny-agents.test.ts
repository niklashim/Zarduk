import { describe, expect, it } from "vitest";
import catalog from "../apps/server/catalog/agency.json" with { type: "json" };
import { Store } from "../apps/server/src/store.js";
import {
  organization,
  seedOrganization,
} from "../apps/server/src/organization.js";
import { installLocalAgents } from "../apps/server/src/bundled-agency.js";
import {
  fitForTokens,
  localAgentTemplateId,
  localAgents,
  profileFit,
  tinyAgents,
} from "../packages/shared/src/local-agents.js";
import { agencyCategoryLabel } from "../packages/shared/src/agency.js";

describe("tiny agent profiles", () => {
  it("stay under ~120 tokens with numbered steps and a limit", () => {
    expect(tinyAgents.length).toBeGreaterThanOrEqual(8);
    for (const a of tinyAgents) {
      expect(a.instructions.length, a.key).toBeLessThanOrEqual(480);
      expect(a.key).toMatch(/^tiny_/);
      expect(a.instructions).toMatch(/^1\. /m);
      expect(a.instructions).toMatch(/^Output: /m);
      expect(a.instructions).toContain("If unsure, say so.");
      expect(profileFit(a.instructions).fit).toBe("tiny");
    }
  });

  it("have keys unique across every local tier", () => {
    const keys = [...localAgents, ...tinyAgents].map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(tinyAgents.filter((a) => a.coordinator)).toHaveLength(1);
  });

  it("point to counterparts that exist in the library", () => {
    const paths = new Set(catalog.profiles.map((p) => p.path));
    for (const a of tinyAgents)
      if (a.counterpart) expect(paths, a.key).toContain(a.counterpart);
  });

  it("are a separate size band below compact", () => {
    expect(fitForTokens(120)).toMatchObject({
      fit: "tiny",
      label: "Tiny · 4–8K models",
    });
    expect(fitForTokens(150).fit).toBe("tiny");
    expect(fitForTokens(151).fit).toBe("compact");
    expect(fitForTokens(1500).fit).toBe("compact");
    expect(fitForTokens(1501).fit).toBe("local16k");
    expect(fitForTokens(2500).fit).toBe("local16k");
    expect(fitForTokens(2501).fit).toBe("large");
    // The existing compact profiles keep their tag.
    for (const a of localAgents)
      expect(profileFit(a.instructions).fit, a.key).toBe("compact");
    expect(agencyCategoryLabel("tiny")).toBe("Tiny (very small models)");
  });

  it("install once as immutable read-only templates", () => {
    const store = new Store(":memory:");
    seedOrganization(store);
    installLocalAgents(store);
    const templates = organization(store).templates;
    for (const a of tinyAgents) {
      const t = templates.find((t) => t.id === localAgentTemplateId(a.key));
      expect(t, a.key).toMatchObject({
        id: `local_${a.key}_v1`,
        discipline: "tiny",
        version: "zarduk-tiny-v1",
        readOnly: true,
        instructions: a.instructions,
        baseRole: a.coordinator ? "dev_manager" : "dev_gameplay",
      });
    }
    expect(
      templates.find((t) => t.id === localAgentTemplateId("project_manager")),
    ).toMatchObject({ discipline: "local", role: "local_manager" });
    const roles = templates
      .filter((t) => ["local", "tiny"].includes(t.discipline))
      .map((t) => t.role);
    expect(new Set(roles).size).toBe(roles.length);
    installLocalAgents(store);
    expect(organization(store).templates).toHaveLength(templates.length);
  });
});
