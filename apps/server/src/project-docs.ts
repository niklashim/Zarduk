import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Project } from "../../../packages/shared/src/types.js";
import {
  redactSecrets,
  secretPath,
} from "../../../packages/shared/src/secrets.js";

/**
 * Read-only access to a project's Markdown documents for the Docs page:
 * the README first, then other Markdown files near the top of the project.
 * Paths are checked against the real project folder, symlinks are not
 * followed and credential-like files are never served.
 */
const MARKDOWN = /\.(md|markdown|mdx)$/i;
const IMAGES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};
const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "vendor",
  "target",
  ".venv",
  "__pycache__",
]);
const MAX_FILES = 300;
const bad = (message: string, status = 400) =>
  Object.assign(Error(message), { status });

async function resolveInside(project: Project, relative: string) {
  const root = await realpath(project.path);
  if (
    !relative ||
    relative.includes("\0") ||
    path.isAbsolute(relative) ||
    secretPath(relative)
  )
    throw bad("Unknown document", 404);
  const full = path.resolve(root, relative);
  if (!full.startsWith(root + path.sep)) throw bad("Unknown document", 404);
  let info;
  try {
    info = await lstat(full);
    // A link anywhere on the way could lead out of the project.
    if ((await realpath(full)) !== full) throw bad("Unknown document", 404);
  } catch {
    throw bad("Unknown document", 404);
  }
  if (!info.isFile()) throw bad("Unknown document", 404);
  return { full, size: info.size };
}

/** Markdown files, README first, then by path; at most three folders deep. */
export async function listDocs(project: Project) {
  const root = await realpath(project.path);
  const found: string[] = [];
  async function walk(dir: string, depth: number) {
    if (found.length >= MAX_FILES) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= MAX_FILES) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (
          depth < 3 &&
          !SKIP.has(entry.name) &&
          (!entry.name.startsWith(".") || entry.name === ".github")
        )
          await walk(full, depth + 1);
      } else if (
        entry.isFile() &&
        MARKDOWN.test(entry.name) &&
        !secretPath(relative)
      )
        found.push(relative);
    }
  }
  await walk(root, 0);
  const rank = (file: string) =>
    /^readme\.(md|markdown|mdx)$/i.test(file)
      ? 0
      : !file.includes("/")
        ? 1
        : file.startsWith("docs/")
          ? 2
          : 3;
  return found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export async function readDoc(project: Project, relative: string) {
  if (!MARKDOWN.test(relative)) throw bad("Unknown document", 404);
  const { full, size } = await resolveInside(project, relative);
  if (size > 1024 * 1024) throw bad("This document is larger than 1 MB", 413);
  return {
    path: relative,
    markdown: redactSecrets(await readFile(full, "utf8")),
  };
}

/** An image a document refers to, with its content type. */
export async function readDocImage(project: Project, relative: string) {
  const type = IMAGES[path.extname(relative).toLowerCase()];
  if (!type) throw bad("Unknown image", 404);
  const { full, size } = await resolveInside(project, relative);
  if (size > 8 * 1024 * 1024) throw bad("This image is larger than 8 MB", 413);
  return { type, data: await readFile(full) };
}

// ---- File browser and editor ----

const digestOf = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");
const HIDDEN = new Set([".git", ".DS_Store"]);
const EDIT_LIMIT = 1024 * 1024;

export type FileEntry = {
  name: string;
  path: string;
  kind: "folder" | "file";
  size?: number;
};

/** One folder's entries, folders first. Links and credential files are left out. */
export async function listFolder(project: Project, relative: string) {
  const root = await realpath(project.path);
  const full = path.resolve(root, relative || ".");
  if (full !== root && !full.startsWith(root + path.sep))
    throw bad("Unknown folder", 404);
  try {
    if ((await realpath(full)) !== full || !(await lstat(full)).isDirectory())
      throw bad("Unknown folder", 404);
  } catch {
    throw bad("Unknown folder", 404);
  }
  const entries: FileEntry[] = [];
  for (const entry of await readdir(full, { withFileTypes: true })) {
    if (HIDDEN.has(entry.name) || entry.isSymbolicLink()) continue;
    const at = path
      .relative(root, path.join(full, entry.name))
      .split(path.sep)
      .join("/");
    if (entry.isDirectory())
      entries.push({ name: entry.name, path: at, kind: "folder" });
    else if (entry.isFile() && !secretPath(at))
      entries.push({
        name: entry.name,
        path: at,
        kind: "file",
        size: (await lstat(path.join(full, entry.name))).size,
      });
    if (entries.length >= 2000) break;
  }
  return entries.sort(
    (a, b) =>
      Number(b.kind === "folder") - Number(a.kind === "folder") ||
      a.name.localeCompare(b.name),
  );
}

/** A file's text for viewing and editing, with a digest for safe saving. */
export async function readFileText(project: Project, relative: string) {
  const { full, size } = await resolveInside(project, relative);
  const image = !!IMAGES[path.extname(relative).toLowerCase()];
  if (size > EDIT_LIMIT)
    return { path: relative, size, image, tooLarge: true as const };
  const data = await readFile(full);
  // A NUL byte in the first part marks a binary file.
  if (data.subarray(0, 8000).includes(0))
    return { path: relative, size, image, binary: true as const };
  const text = data.toString("utf8");
  return {
    path: relative,
    size,
    image,
    text: redactSecrets(text),
    digest: digestOf(data),
    // A file with redacted content must not be saved back in that form.
    editable: redactSecrets(text) === text,
  };
}

/**
 * Save an owner's edit to an existing file, only if it still matches what
 * they opened. Runs in the worker: Studio's project mount is read-only.
 */
export async function writeFileText(
  project: Project,
  relative: string,
  text: string,
  expectedDigest: string,
) {
  if (Buffer.byteLength(text) > EDIT_LIMIT)
    throw bad("Files are limited to 1 MB in the editor", 413);
  if (/(^|\/)\.git(\/|$)/.test(relative)) throw bad("Unknown document", 404);
  const { full } = await resolveInside(project, relative);
  if (digestOf(await readFile(full)) !== expectedDigest)
    throw bad(
      "This file changed since you opened it. Reload it to see the latest version.",
      409,
    );
  const temporary = `${full}.zarduk-tmp`;
  try {
    const mode = (await lstat(full)).mode & 0o777;
    await writeFile(temporary, text, { mode });
    await rename(temporary, full);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EACCES" && code !== "EPERM") throw error;
    await rm(temporary, { force: true }).catch(() => undefined);
    await writeFile(full, text);
  }
  return {
    path: relative,
    digest: digestOf(text),
    size: Buffer.byteLength(text),
  };
}

/** A path for a file that does not exist yet, checked like an existing one. */
async function resolveNew(project: Project, relative: string) {
  const root = await realpath(project.path);
  const clean = relative.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    !clean ||
    clean.length > 400 ||
    /[\0\n\r]/.test(clean) ||
    path.isAbsolute(clean) ||
    clean.endsWith("/") ||
    secretPath(clean) ||
    clean.split("/").some((part) => part === ".git" || part === ".." || !part)
  )
    throw bad("Choose a file path inside the project, such as src/notes.md");
  const full = path.resolve(root, clean);
  if (!full.startsWith(root + path.sep))
    throw bad("Choose a file path inside the project");
  // The nearest folder that exists must really be inside the project.
  let parent = path.dirname(full);
  while (parent !== root) {
    const info = await lstat(parent).catch(() => undefined);
    if (info) {
      if (!info.isDirectory() || (await realpath(parent)) !== parent)
        throw bad("That folder can't be used");
      break;
    }
    parent = path.dirname(parent);
  }
  if (await lstat(full).catch(() => undefined))
    throw bad("A file or folder with that name already exists", 409);
  return { full, relative: clean };
}

/** Owner file operations from the Files page (worker side). */
export async function fileOperation(
  project: Project,
  input:
    | { op: "create"; path: string }
    | { op: "rename"; path: string; to: string }
    | { op: "delete"; path: string },
) {
  if (input.op === "create") {
    const target = await resolveNew(project, input.path);
    await mkdir(path.dirname(target.full), { recursive: true });
    await writeFile(target.full, "", { flag: "wx" });
    return { path: target.relative };
  }
  if (/(^|\/)\.git(\/|$)/.test(input.path)) throw bad("Unknown document", 404);
  const { full } = await resolveInside(project, input.path);
  if (input.op === "delete") {
    await rm(full);
    return { path: input.path };
  }
  const target = await resolveNew(project, input.to);
  await mkdir(path.dirname(target.full), { recursive: true });
  await rename(full, target.full);
  return { path: target.relative };
}
