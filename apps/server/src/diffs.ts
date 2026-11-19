import { readFile, lstat, mkdtemp, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import {
  secretPath,
  redactSecrets,
} from "../../../packages/shared/src/secrets.js";
import type {
  FileChange,
  Project,
} from "../../../packages/shared/src/types.js";
const exec = promisify(execFile);
export async function textSnapshot(
  project: Project,
  files: Map<string, string>,
) {
  const result = new Map<string, string>();
  let bytes = 0;
  for (const name of files.keys()) {
    if (secretPath(name)) continue;
    const full = path.join(project.path, name);
    const info = await lstat(full);
    if (info.isSymbolicLink()) continue;
    if (info.size > 128000 || bytes + info.size > 2000000) continue;
    const data = await readFile(full);
    if (data.includes(0)) continue;
    result.set(name, data.toString("utf8"));
    bytes += info.size;
  }
  return result;
}
export async function changedDiffs(
  project: Project,
  changes: FileChange[],
  before: Map<string, string>,
) {
  const result: { path: string; patch: string; unavailable?: string }[] = [];
  for (const change of changes.slice(0, 50)) {
    if (secretPath(change.path)) {
      result.push({
        path: change.path,
        patch: "",
        unavailable: "Sensitive file contents are excluded from review output",
      });
      continue;
    }
    if (change.kind !== "added" && !before.has(change.path)) {
      result.push({
        path: change.path,
        patch: "",
        unavailable:
          "Binary, large file, or pre-run text snapshot limit; compare the workspace/checkpoint manually.",
      });
      continue;
    }
    let after = "";
    try {
      if (change.kind !== "deleted") {
        const full = path.join(project.path, change.path);
        const info = await lstat(full);
        if (info.isSymbolicLink())
          throw Error("Symbolic link contents are not read for review");
        if (info.size > 128000) throw Error("File exceeds 128 KB review limit");
        const bytes = await readFile(full);
        if (bytes.includes(0)) throw Error("Binary file");
        after = bytes.toString("utf8");
      }
    } catch (e) {
      result.push({
        path: change.path,
        patch: "",
        unavailable: (e as Error).message,
      });
      continue;
    }
    const tmp = await mkdtemp(path.join(os.tmpdir(), "studio-diff-"));
    try {
      await writeFile(path.join(tmp, "before"), before.get(change.path) || "");
      await writeFile(path.join(tmp, "after"), after);
      let patch = "";
      try {
        patch = (
          await exec(
            "git",
            [
              "diff",
              "--no-index",
              "--no-ext-diff",
              "--no-textconv",
              "--",
              "before",
              "after",
            ],
            { cwd: tmp, timeout: 5000, maxBuffer: 500000 },
          )
        ).stdout;
      } catch (e) {
        const error = e as Error & { code: number; stdout?: string };
        if (error.code !== 1) throw e;
        patch = error.stdout || "";
      }
      result.push({
        path: change.path,
        patch: redactSecrets(patch)
          .replaceAll("a/before", `a/${change.path}`)
          .replaceAll("b/after", `b/${change.path}`),
      });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  if (changes.length > 50)
    result.push({
      path: "(additional files)",
      patch: "",
      unavailable:
        "Diff view limited to 50 files; all changed paths remain listed.",
    });
  return result;
}
