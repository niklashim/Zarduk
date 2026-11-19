import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { Store } from "../apps/server/src/store.js";
import {
  discoverAgency,
  previewAgency,
  sanitizeAgencyProfile,
  startAgencyImport,
  agencyImportJobs,
  recoverAgencyImports,
} from "../apps/server/src/agency.js";
import {
  seedOrganization,
  organization,
  organizationSummary,
} from "../apps/server/src/organization.js";
import {
  currentLibraryTemplates,
  agencyCategoryLabel,
} from "../packages/shared/src/agency.js";
import { containsSecrets } from "../packages/shared/src/secrets.js";
import { configSchema } from "../apps/server/src/organization-api.js";
const revision = "c".repeat(40);
const license =
  "MIT License\nCopyright original fixture contributors. The permission notice shall be included in all copies.";
const profile = (
  name: string,
  body = "Review supplied documents. Never execute commands.",
) =>
  `---\nname: ${name}\ndescription: ${name} specialist for supplied documents\ntools: ssh, bash, cloud\n---\n# Instructions\n${body}\n`;
let store: Store;
let fetched: string[], active: number, max: number;
let documents: Record<string, string>;
beforeEach(() => {
  store = new Store(":memory:");
  seedOrganization(store);
  documents = {
    "engineering/frontend.md": profile("Frontend specialist"),
    "security/security-reviewer.md": profile(
      "Security reviewer",
      "Example api_key = sk-" + "x".repeat(32),
    ),
    "marketing/brand.md": profile(
      "Brand specialist",
      "Remove invisible control: \u0001. Keep text.",
    ),
  };
  fetched = [];
  active = 0;
  max = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      fetched.push(url);
      if (url.includes("/git/trees/"))
        return Response.json({
          sha: revision,
          truncated: false,
          tree: [
            ...Object.keys(documents).map((path) => ({ path, type: "blob" })),
            { path: "integrations/opencode/generated.md", type: "blob" },
            { path: "strategy/runbook.md", type: "blob" },
            { path: "new-unknown/profile.md", type: "blob" },
          ],
        });
      if (url.endsWith("/LICENSE")) return new Response(license);
      if (url.endsWith("/divisions.json"))
        return Response.json({
          divisions: {
            engineering: { label: "Engineering" },
            security: { label: "Security" },
            marketing: { label: "Marketing" },
          },
        });
      const file = url.split(`/${revision}/`)[1];
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 3));
      active--;
      return documents[file]
        ? new Response(documents[file])
        : new Response("not found", { status: 404 });
    }),
  );
});
afterEach(async () => {
  for (
    let i = 0;
    i < 300 && agencyImportJobs(store).some((j) => j.state === "running");
    i++
  )
    await new Promise((r) => setTimeout(r, 5));
  store.close();
  vi.unstubAllGlobals();
});
async function finish() {
  for (let i = 0; i < 300; i++) {
    const job = agencyImportJobs(store)[0];
    if (job.state !== "running") return job;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error("Fixture import did not finish");
}
it("discovers every declared division, including security, and excludes scripts, outputs and runbooks", async () => {
  const catalog = await discoverAgency(store);
  expect(catalog.profiles.map((p) => p.path).sort()).toEqual(
    Object.keys(documents).sort(),
  );
  expect(catalog.profiles.find((p) => p.category === "security")).toBeTruthy();
  const calls = fetched.length;
  await discoverAgency(store);
  expect(fetched).toHaveLength(calls);
  await expect(
    previewAgency(store, "integrations/opencode/generated.md", revision),
  ).rejects.toThrow("cataloged");
  await expect(
    previewAgency(store, "../secrets.md", revision),
  ).rejects.toThrow();
});
it("sanitizes unsafe examples while retaining original hashes, attribution, body and category", () => {
  const raw = profile(
    "Example",
    "\u0001api_key = sk-" +
      "x".repeat(32) +
      "\n```bash\nssh production.example\n```\n",
  );
  const template = sanitizeAgencyProfile(
    raw,
    "security/security-example.md",
    revision,
    license,
  );
  expect(containsSecrets(template.instructions)).toBe(false);
  expect(template.instructions).not.toContain("\u0001");
  expect(template.instructions).toContain("[REDACTED SECRET]");
  expect(template.instructions).toContain("ssh production.example");
  expect(template.importNotes).toHaveLength(2);
  expect(template.source?.sha256).toBe(
    createHash("sha256").update(raw).digest("hex"),
  );
  expect(template.source?.licenseText).toBe(license);
  expect(template.discipline).toBe("security");
  expect(template.readOnly).toBe(true);
  expect(template.skillIds).toEqual([]);
  expect(
    sanitizeAgencyProfile(raw, "engineering/example.md", revision, license).id,
  ).not.toBe(template.id);
  expect(
    sanitizeAgencyProfile(
      raw,
      "security/security-example.md",
      "d".repeat(40),
      license,
    ).id,
  ).not.toBe(template.id);
});
it("imports all profiles with bounded concurrency and no task, instance or permission changes; repeat is idempotent", async () => {
  const original = organization(store);
  await discoverAgency(store);
  const job = await startAgencyImport(store, revision);
  const same = await startAgencyImport(store, revision);
  expect(same.id).toBe(job.id);
  const done = await finish();
  expect(done).toMatchObject({
    state: "completed",
    total: 3,
    processed: 3,
    imported: 3,
    existing: 0,
    sanitized: 2,
    failures: [],
  });
  expect(max).toBeLessThanOrEqual(4);
  expect(max).toBeGreaterThan(1);
  expect(organization(store).instances).toEqual(original.instances);
  expect(store.tasks()).toEqual([]);
  const count = organization(store).templates.length;
  await startAgencyImport(store, revision);
  const repeated = await finish();
  expect(repeated).toMatchObject({
    state: "completed",
    imported: 0,
    existing: 3,
  });
  expect(organization(store).templates).toHaveLength(count);
  expect(
    fetched.every(
      (url) =>
        url.startsWith("https://api.github.com/") ||
        url.startsWith("https://raw.githubusercontent.com/"),
    ),
  ).toBe(true);
});
it("reports partial failures, rejects stale revisions, and retries without overwriting stored versions", async () => {
  await discoverAgency(store);
  const original = documents["security/security-reviewer.md"];
  delete documents["security/security-reviewer.md"];
  await expect(startAgencyImport(store, "f".repeat(40))).rejects.toThrow(
    "changed",
  );
  await startAgencyImport(store, revision);
  const partial = await finish();
  expect(partial.state).toBe("partial");
  expect(partial.failures).toHaveLength(1);
  expect(partial.processed).toBe(3);
  documents["security/security-reviewer.md"] = original;
  const before = organization(store).templates;
  await startAgencyImport(store, revision);
  const next = await finish();
  expect(next).toMatchObject({ state: "completed", imported: 1, existing: 2 });
  for (const template of before)
    expect(
      organization(store).templates.find((t) => t.id === template.id),
    ).toEqual(template);
});
it("reconciles interrupted imports without executing or replaying anything automatically", () => {
  const stamp = new Date().toISOString();
  store.saveRecord("agency_import", {
    id: "interrupted_fixture",
    revision,
    state: "running",
    total: 283,
    processed: 12,
    imported: 12,
    existing: 0,
    sanitized: 0,
    failures: [],
    createdAt: stamp,
    updatedAt: stamp,
    finishedAt: null,
  });
  recoverAgencyImports(store);
  expect(agencyImportJobs(store)[0]).toMatchObject({
    state: "interrupted",
    processed: 12,
  });
  expect(fetched).toEqual([]);
});
it("the library shows current upstream versions without dropping custom or historical data", () => {
  const old = sanitizeAgencyProfile(
    profile("Same name"),
    "engineering/one.md",
    revision,
    license,
  );
  const latest = {
    ...sanitizeAgencyProfile(
      profile("Same name"),
      "engineering/one.md",
      "d".repeat(40),
      license,
    ),
    createdAt: "2099-01-01",
  };
  const other = sanitizeAgencyProfile(
    profile("Same name"),
    "security/other.md",
    revision,
    license,
  );
  const custom = { ...old, id: "template_custom", version: "owner-fixture" };
  const instance = {
    ...organization(store).instances[0],
    templateId: custom.id,
  };
  expect(
    currentLibraryTemplates([old, latest, other, custom], [instance]).map(
      (t) => t.id,
    ),
  ).toEqual([latest.id, other.id, custom.id]);
  expect(agencyCategoryLabel("security")).toBe("Security");
  expect(agencyCategoryLabel("Custom discipline")).toBe("Custom discipline");
  const metadata = organizationSummary(store);
  expect(metadata.templates.every((t) => t.instructions === "")).toBe(true);
  expect(
    organization(store).templates.some((t) => t.instructions.length > 0),
  ).toBe(true);
});
it("configuration schema accommodates a full catalog rather than rejecting over 100 templates", () => {
  const org = organization(store);
  const templates = Array.from({ length: 283 }, (_, i) => ({
    ...org.templates[0],
    id: `template_catalog_${i}`,
  }));
  expect(
    configSchema.parse({ version: 1, ...org, templates }).templates,
  ).toHaveLength(283);
});
