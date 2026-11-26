import { storedRoleFor } from "../../../packages/shared/src/devs.js";
import { createHash } from "node:crypto";
import {
  templateSchema,
  type AgentTemplate,
} from "../../../packages/shared/src/organization.js";
import {
  containsSecrets,
  redactSecrets,
} from "../../../packages/shared/src/secrets.js";
import { fail, newId } from "./organization.js";
import type { AgencyImportJob } from "../../../packages/shared/src/agency.js";
import type { Store } from "./store.js";
const repository = "https://github.com/msitarzewski/agency-agents";
const profilePath = /^[a-z][a-z0-9-]+\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.md$/;
const excluded =
  /^(?:scripts|integrations|examples|strategy|\.github)\/|(?:^|\/)(?:README|CONTRIBUTING|SECURITY)\.md$/i;
export interface AgencyCatalog {
  revision: string;
  repository: string;
  licenseText: string;
  profiles: { path: string; category: string; label: string }[];
  fetchedAt: string;
}
async function limited(url: string, max: number) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    redirect: "error",
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Zarduk-profile-library",
    },
  });
  if (!r.ok || !r.body)
    fail(`Agency source HTTP ${r.status}; no import performed`, 502);
  const reader = r.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) fail("Agency source exceeds safe size limit", 413);
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks).toString("utf8");
}
export async function discoverAgency(
  store: Store,
  refresh = false,
): Promise<AgencyCatalog> {
  const old = store.setting<AgencyCatalog | null>("agency:catalog", null);
  if (old && !refresh) return old;
  const raw = JSON.parse(
    await limited(
      "https://api.github.com/repos/msitarzewski/agency-agents/git/trees/main?recursive=1",
      2000000,
    ),
  );
  if (
    !/^[a-f0-9]{40}$/.test(raw.sha) ||
    raw.truncated ||
    !Array.isArray(raw.tree)
  )
    fail("Agency tree incomplete or invalid", 502);
  const licenseText = await limited(
    `https://raw.githubusercontent.com/msitarzewski/agency-agents/${raw.sha}/LICENSE`,
    10000,
  );
  if (
    !licenseText.startsWith("MIT License") ||
    !licenseText.includes("permission notice shall be included")
  )
    fail("License changed; manual review required before import", 409);
  const divisions = JSON.parse(
    await limited(
      `https://raw.githubusercontent.com/msitarzewski/agency-agents/${raw.sha}/divisions.json`,
      30000,
    ),
  ).divisions;
  if (
    !divisions ||
    typeof divisions !== "object" ||
    Array.isArray(divisions) ||
    Object.keys(divisions).length > 64 ||
    Object.keys(divisions).some((k) => !/^[a-z][a-z-]+$/.test(k))
  )
    fail("Invalid Agency division manifest", 502);
  const profiles = raw.tree
    .filter(
      (e: { path: string; type: string }) =>
        e.type === "blob" &&
        profilePath.test(e.path) &&
        !excluded.test(e.path) &&
        Object.hasOwn(divisions, e.path.split("/")[0]),
    )
    .filter(
      (e: { path: string }) =>
        !/(?:^|\/)(?:(?:readme|contributing)(?:[._-][^/]*)?|security)\.md$/i.test(
          e.path,
        ),
    )
    .map((e: { path: string }) => ({
      path: e.path,
      category: e.path.split("/")[0],
      label: e.path
        .split("/")
        .at(-1)!
        .replace(/\.md$/, "")
        .replaceAll("-", " "),
    }));
  if (
    profiles.length > 2000 ||
    new Set(profiles.map((p: { path: string }) => p.path)).size !==
      profiles.length
  )
    fail("Agency profile count exceeds limits or contains duplicates", 502);
  const catalog = {
    repository,
    revision: raw.sha,
    licenseText,
    profiles,
    fetchedAt: new Date().toISOString(),
  };
  store.saveSetting("agency:catalog", catalog);
  return catalog;
}
export function parseAgencyProfile(
  text: string,
  path: string,
  revision: string,
  licenseText: string,
): AgentTemplate {
  if (
    text.length > 50000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) ||
    containsSecrets(text)
  )
    fail(
      "Profile contains invalid control characters, secret material, or exceeds 50 KB",
    );
  const match = text
    .replace(/^\uFEFF/, "")
    .match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]+)$/);
  if (!match)
    fail("Unsupported profile: Markdown with bounded frontmatter is required");
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^([a-zA-Z][a-zA-Z_-]*):\s*(.*)$/);
    if (m && ["name", "description"].includes(m[1]))
      fields[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  if (
    !fields.name ||
    fields.name.length > 100 ||
    !fields.description ||
    fields.description.length > 1000 ||
    /^[>|]/.test(fields.name) ||
    /^[>|]/.test(fields.description)
  )
    fail(
      "Profile metadata uses unsupported multiline/complex YAML; preview manually instead",
    );
  const sha256 = createHash("sha256").update(text).digest("hex");
  return templateSchema.parse({
    id: `agency_${sha256.slice(0, 24)}`,
    name: fields.name,
    role: `profile_${sha256.slice(0, 20)}`,
    baseRole: storedRoleFor.specialist,
    specialty: fields.description,
    instructions: match[2].trim(),
    version: `${revision}:${sha256.slice(0, 12)}`,
    readOnly: true,
    discipline: path.split("/")[0],
    skillIds: [],
    source: { repository, path, revision, license: "MIT", licenseText, sha256 },
    createdAt: new Date().toISOString(),
  });
}
export async function previewAgency(
  store: Store,
  path: string,
  revision: string,
) {
  const catalog = await discoverAgency(store);
  if (catalog.revision !== revision)
    fail("Catalog revision changed; refresh and preview again", 409);
  if (!profilePath.test(path) || !catalog.profiles.some((p) => p.path === path))
    fail("Only cataloged Markdown profiles can be previewed", 403);
  const template = await loadAgencyTemplate(catalog, path);
  store.saveSetting(`agency:preview:${template.id}`, template);
  return {
    template,
    warnings: [
      "Untrusted instruction-only profile; embedded commands and scripts are never executed by import.",
      "Imported instances default to read-only; model, tools and workspace permissions are configured separately.",
      "Existing instances remain pinned to their immutable template version.",
      ...(template.importNotes || []),
    ],
  };
}
export function sanitizeAgencyProfile(
  text: string,
  path: string,
  revision: string,
  licenseText: string,
) {
  if (Buffer.byteLength(text) > 50000)
    fail("Agency profile exceeds 50 KB", 413);
  const noControls = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
  const safe = redactSecrets(noControls);
  const template = parseAgencyProfile(safe, path, revision, licenseText);
  const sha256 = createHash("sha256").update(text).digest("hex");
  // Hash identifies the original upstream content; stored instructions are sanitized.
  const identity = createHash("sha256")
    .update(`${path}\0${revision}\0${sha256}`)
    .digest("hex");
  return {
    ...template,
    id: `agency_${identity.slice(0, 24)}`,
    role: `profile_${identity.slice(0, 20)}`,
    version: `${revision}:${sha256.slice(0, 12)}`,
    source: { ...template.source!, sha256 },
    importNotes: [
      ...(noControls !== text
        ? ["Invisible control characters removed during import."]
        : []),
      ...(safe !== noControls
        ? ["Credential-like example values redacted during import."]
        : []),
    ],
  } satisfies AgentTemplate;
}
async function loadAgencyTemplate(catalog: AgencyCatalog, path: string) {
  const text = await limited(
    `https://raw.githubusercontent.com/msitarzewski/agency-agents/${catalog.revision}/${path}`,
    50000,
  );
  return sanitizeAgencyProfile(
    text,
    path,
    catalog.revision,
    catalog.licenseText,
  );
}
export function importAgency(store: Store, id: string) {
  const template =
    store.setting<AgentTemplate | null>(`agency:preview:${id}`, null) ||
    fail("Preview this exact profile version before importing", 409);
  const old = store.records<AgentTemplate>("template").find((t) => t.id === id);
  if (!old) store.saveRecord("template", template);
  store.event(
    null,
    "template.imported",
    `${template.name} · ${template.version} · MIT · no executable installed`,
  );
  return old || template;
}

export function agencyImportJobs(store: Store) {
  return store.records<AgencyImportJob>("agency_import").reverse();
}
export function recoverAgencyImports(store: Store) {
  for (const job of agencyImportJobs(store))
    if (job.state === "running")
      store.saveRecord("agency_import", {
        ...job,
        state: "interrupted",
        updatedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      });
}
const activeImports = new WeakSet<Store>();
export async function startAgencyImport(
  store: Store,
  revision: string,
): Promise<AgencyImportJob> {
  const catalog = await discoverAgency(store);
  if (catalog.revision !== revision)
    fail("Catalog revision changed; refresh before importing", 409);
  if (activeImports.has(store))
    return (
      agencyImportJobs(store).find((j) => j.state === "running") ||
      fail("An import is already running", 409)
    );
  const now = new Date().toISOString();
  const job: AgencyImportJob = {
    id: newId("agencyimport"),
    revision,
    state: "running",
    total: catalog.profiles.length,
    processed: 0,
    imported: 0,
    existing: 0,
    sanitized: 0,
    failures: [],
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
  };
  store.saveRecord("agency_import", job);
  store.event(
    null,
    "agency.import.started",
    `Importing ${job.total} instruction profiles at ${revision}; no agents or tools started`,
  );
  activeImports.add(store);
  void runAgencyImport(store, job, catalog)
    .finally(() => activeImports.delete(store))
    .catch(() => {
      // If shutdown closes SQLite, the durable running record is reconciled as
      // interrupted at startup. Retrying reuses immutable content IDs.
    });
  return job;
}
async function runAgencyImport(
  store: Store,
  job: AgencyImportJob,
  catalog: AgencyCatalog,
) {
  let cursor = 0;
  const started = performance.now();
  const known = new Set(
    store.records<AgentTemplate>("template").map((t) => t.id),
  );
  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (;;) {
          if (performance.now() - started > 600000) return;
          const profile = catalog.profiles[cursor++];
          if (!profile) return;
          try {
            const template = await loadAgencyTemplate(catalog, profile.path);
            store.db.exec("BEGIN IMMEDIATE");
            try {
              const exists = known.has(template.id);
              const next = {
                ...job,
                existing: job.existing + (exists ? 1 : 0),
                imported: job.imported + (exists ? 0 : 1),
                processed: job.processed + 1,
                sanitized:
                  job.sanitized + (template.importNotes?.length ? 1 : 0),
                updatedAt: new Date().toISOString(),
              };
              if (!exists) {
                store.saveRecord("template", template);
              }
              store.saveRecord("agency_import", next);
              store.db.exec("COMMIT");
              known.add(template.id);
              Object.assign(job, next);
            } catch (e) {
              store.db.exec("ROLLBACK");
              throw e;
            }
          } catch (e) {
            job.processed++;
            job.failures.push({
              path: profile.path,
              error: redactSecrets((e as Error).message).slice(0, 500),
            });
            job.updatedAt = new Date().toISOString();
            store.saveRecord("agency_import", job);
          }
        }
      }),
    );
    job.state =
      job.processed < job.total
        ? "interrupted"
        : job.failures.length
          ? "partial"
          : "completed";
  } catch {
    job.state = "interrupted";
  }
  job.finishedAt = job.updatedAt = new Date().toISOString();
  store.saveRecord("agency_import", job);
  store.event(
    null,
    "agency.import.finished",
    `${job.state}: ${job.imported} added, ${job.existing} existing, ${job.failures.length} failures; no agent instances started`,
  );
}
