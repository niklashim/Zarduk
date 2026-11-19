import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { Project } from "../../../packages/shared/src/types.js";
const exec = promisify(execFile);
export async function checkpoint(project: Project, consent: boolean) {
  if (!consent) throw new Error("Explicit checkpoint consent is required");
  const args = [
    "-c",
    "safe.directory=" + project.path,
    "-c",
    "core.hooksPath=/dev/null",
  ];
  const git = async (command: string[], env = process.env) =>
    (
      await exec("git", [...args, ...command], {
        cwd: project.path,
        env,
        timeout: 120000,
        maxBuffer: 1024 * 1024,
      })
    ).stdout.trim();
  let root: string;
  try {
    root = await git(["rev-parse", "--show-toplevel"]);
  } catch {
    await git(["init"]);
    root = await git(["rev-parse", "--show-toplevel"]);
  }
  if (root !== project.path)
    throw new Error(
      "Checkpoint requires the project to be its own Git working tree",
    );
  const gitdir = await git(["rev-parse", "--absolute-git-dir"]);
  const index = path.join(gitdir, `studio-index-${randomUUID()}`);
  const env = {
    ...process.env,
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: "Local Studio",
    GIT_AUTHOR_EMAIL: "studio@localhost",
    GIT_COMMITTER_NAME: "Local Studio",
    GIT_COMMITTER_EMAIL: "studio@localhost",
  };
  try {
    let parent: string | undefined;
    try {
      parent = await git(["rev-parse", "--verify", "HEAD"]);
    } catch {
      /* Empty repo. */
    }
    await git(parent ? ["read-tree", parent] : ["read-tree", "--empty"], env);
    await git(["add", "-A", "--", "."], env);
    const tree = await git(["write-tree"], env);
    const commit = await git(
      [
        "commit-tree",
        tree,
        ...(parent ? ["-p", parent] : []),
        "-m",
        "Studio pre-run checkpoint",
      ],
      env,
    );
    const ref = `refs/studio/checkpoints/${randomUUID()}`;
    await git(["update-ref", ref, commit], env);
    return { ref, commit };
  } finally {
    await rm(index, { force: true });
    await rm(index + ".lock", { force: true });
  }
}
