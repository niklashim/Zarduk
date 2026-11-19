import { readdir, readFile, realpath, lstat, readlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type {
  FileChange,
  Project,
} from "../../../packages/shared/src/types.js";
const exec = promisify(execFile);
const excluded = new Set([
  ".git",
  ".godot",
  ".opencode",
  "node_modules",
  "dist",
  ".DS_Store",
  "artifacts",
  "exports",
  "releases",
]);

export async function projectPath(project: Project) {
  const actual = await realpath(project.path);
  if (actual !== project.path)
    throw new Error("Project root must be a canonical path, not a symlink");
  return actual;
}
export async function snapshotFiles(
  project: Project,
  options: { allowSymlinks?: boolean } = {},
): Promise<Map<string, string>> {
  const root = await projectPath(project);
  const files = new Map<string, string>();
  let bytes = 0;
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (excluded.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        if (!options.allowSymlinks)
          throw new Error(
            "Symlinks are not supported in the restricted profile",
          );
        files.set(
          path.relative(root, full),
          "symlink:" +
            createHash("sha256")
              .update(await readlink(full))
              .digest("hex"),
        );
        continue;
      }
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const stat = await lstat(full);
      bytes += stat.size;
      if (files.size >= 10000 || bytes > 1024 * 1024 * 1024)
        throw new Error("Project snapshot limit: 10,000 files / 1 GB");
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(full)) hash.update(chunk);
      files.set(path.relative(root, full), hash.digest("hex"));
    }
  }
  await walk(root);
  return files;
}
export function fileChanges(
  before: Map<string, string>,
  after: Map<string, string>,
): FileChange[] {
  const result: FileChange[] = [];
  for (const [name, hash] of after) {
    if (!before.has(name)) result.push({ path: name, kind: "added" });
    else if (before.get(name) !== hash)
      result.push({ path: name, kind: "modified" });
  }
  for (const name of before.keys())
    if (!after.has(name)) result.push({ path: name, kind: "deleted" });
  return result.sort((a, b) => a.path.localeCompare(b.path));
}
export async function gitStatus(project: Project) {
  try {
    const cwd = await projectPath(project);
    const opts = {
      cwd,
      timeout: 5000,
      maxBuffer: 512000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    };
    const [branch, status] = await Promise.all([
      exec(
        "git",
        ["-c", `safe.directory=${cwd}`, "branch", "--show-current"],
        opts,
      ),
      exec("git", ["-c", `safe.directory=${cwd}`, "status", "--short"], opts),
    ]);
    return {
      available: true,
      branch: branch.stdout.trim() || "(detached)",
      dirty: !!status.stdout.trim(),
      output: status.stdout.trim(),
    };
  } catch {
    return {
      available: false,
      branch: null,
      dirty: null,
      output:
        "No Git repository detected. A consented pre-run checkpoint can initialize one in this isolated workspace.",
    };
  }
}
