import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Project } from "../../../packages/shared/src/types.js";
const exec = promisify(execFile);
export async function checkpoint(project: Project, consent: boolean) {
  if (!consent) throw new Error("Explicit checkpoint consent is required");
  const directory = await realpath(project.path);
  const args = ["-c", "core.hooksPath=/dev/null"];
  const git = async (command: string[], env = process.env) =>
    (
      await exec("git", [...args, ...command], {
        cwd: directory,
        env,
        timeout: 120000,
        maxBuffer: 1024 * 1024,
      })
    ).stdout.trim();
  try {
    // A bind-mounted repository may have a different owner from the worker.
    // Discover its root first, then scope Git's ownership exception to that root.
    const root = await git(
      ["-c", "safe.directory=*", "rev-parse", "--show-toplevel"],
      { ...process.env, LC_ALL: "C" },
    );
    args.push("-c", "safe.directory=" + root);
  } catch (error) {
    if (
      !String((error as { stderr?: string }).stderr).includes(
        "not a git repository",
      )
    )
      throw error;
    args.push("-c", "safe.directory=" + directory);
    await git(["init"]);
  }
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
    // From the project directory, "." limits staging to the selected subtree.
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

/**
 * Undo one task's file changes from its pre-run checkpoint: restore the files
 * it modified or deleted and remove the files it added. Only the listed paths
 * are touched. A fresh checkpoint of the current state is taken first, so the
 * revert can itself be undone.
 */
export async function restoreCheckpoint(
  project: Project,
  ref: string,
  changes: { path: string; kind: "added" | "modified" | "deleted" }[],
) {
  if (!/^refs\/studio\/checkpoints\/[0-9a-f-]{36}$/.test(ref))
    throw new Error("Unknown checkpoint");
  const directory = await realpath(project.path);
  const targets = changes.map((change) => {
    const full = path.resolve(directory, change.path);
    if (!full.startsWith(directory + path.sep))
      throw new Error(`Path outside the project: ${change.path}`);
    return { ...change, full };
  });
  const safety = await checkpoint(project, true);
  const run = (args: string[], encoding: "utf8" | "buffer" = "utf8") =>
    exec(
      "git",
      ["-c", "core.hooksPath=/dev/null", "-c", "safe.directory=*", ...args],
      {
        cwd: directory,
        timeout: 120000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: encoding as BufferEncoding,
      },
    );
  const root = String(
    (await run(["rev-parse", "--show-toplevel"])).stdout,
  ).trim();
  const commit = String(
    (await run(["rev-parse", "--verify", ref])).stdout,
  ).trim();
  for (const target of targets) {
    if (target.kind === "added") {
      await rm(target.full, { force: true });
      continue;
    }
    const repoPath = path.relative(root, target.full).split(path.sep).join("/");
    const blob = (
      await run(["cat-file", "blob", `${commit}:${repoPath}`], "buffer")
    ).stdout as unknown as Buffer;
    await mkdir(path.dirname(target.full), { recursive: true });
    await writeFile(target.full, blob);
  }
  return { restored: targets.length, undoRef: safety.ref };
}
