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

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,118}[A-Za-z0-9]$/;

function ownerGit(directory: string, author = "Zarduk") {
  const name = author.replace(/[<>\n\r]/g, "").trim() || "Zarduk agent";
  return (args: string[]) =>
    exec(
      "git",
      ["-c", "core.hooksPath=/dev/null", "-c", "safe.directory=*", ...args],
      {
        cwd: directory,
        timeout: 120000,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          LC_ALL: "C",
          GIT_AUTHOR_NAME: name,
          GIT_AUTHOR_EMAIL: "agent@zarduk.local",
          GIT_COMMITTER_NAME: "Zarduk",
          GIT_COMMITTER_EMAIL: "studio@zarduk.local",
        },
      },
    );
}

/**
 * Run the owner's check command (tests, lint) in the project before a commit.
 * It runs with a minimal environment: the worker's own variables are not
 * passed on.
 */
export async function runCheck(directory: string, command: string) {
  try {
    const { stdout, stderr } = await exec("sh", ["-c", command], {
      cwd: directory,
      timeout: 600000,
      maxBuffer: 16 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CI: "1",
        LC_ALL: "C",
      },
    });
    return { passed: true, output: (stdout + stderr).slice(-4000) };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    return {
      passed: false,
      output: ((e.stdout || "") + (e.stderr || "") || e.message).slice(-4000),
    };
  }
}

/**
 * Commit exactly the listed paths (a finished task's changes). Anything else
 * in the working tree, staged or not, is left as it is. Returns the new
 * commit, or null when those paths hold nothing to commit or the check failed.
 * - `check`: a command that must succeed first (the owner's tests or lint).
 * - `branch`: commit there instead of the checked-out branch; it is created
 *   from the current commit when missing, and `base` reports where it started.
 * Repository hooks are not run.
 */
export async function commitChanges(
  project: Project,
  paths: string[],
  input: { message: string; author: string; check?: string; branch?: string },
) {
  const directory = await realpath(project.path);
  for (const file of paths) {
    const full = path.resolve(directory, file);
    if (!full.startsWith(directory + path.sep))
      throw new Error(`Path outside the project: ${file}`);
  }
  if (input.branch && !BRANCH.test(input.branch))
    throw new Error("Unsupported branch name");
  const check = input.check?.trim()
    ? await runCheck(directory, input.check.trim())
    : undefined;
  if (check && !check.passed)
    return {
      commit: null,
      files: 0,
      check,
      branch: input.branch,
      base: undefined as string | undefined,
    };
  const run = ownerGit(directory, input.author);
  let base: string | undefined;
  if (input.branch) {
    const current = (await run(["branch", "--show-current"])).stdout.trim();
    if (current !== input.branch) {
      const exists = await run([
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/heads/${input.branch}`,
      ]).then(
        () => true,
        () => false,
      );
      // Uncommitted changes travel with the switch; Git refuses when they
      // would be overwritten, and then nothing has changed.
      await run(
        exists
          ? ["checkout", "-q", input.branch]
          : ["checkout", "-q", "-b", input.branch],
      );
      if (!exists) base = current || undefined;
    }
  }
  // Stage each path by itself: an ignored file, or one that was added and
  // removed again, must not stop the others from being committed.
  const staged: string[] = [];
  for (const file of paths) {
    try {
      await run(["add", "-A", "--", file]);
      staged.push(file);
    } catch {
      /* ignored by .gitignore or no longer present anywhere */
    }
  }
  const nothing = { commit: null, files: 0, check, branch: input.branch, base };
  if (!staged.length) return nothing;
  // Only paths that differ from the last commit can be named to `commit`.
  let changed: string[];
  try {
    const { stdout } = await run([
      "diff",
      "--cached",
      "--name-only",
      "-z",
      "--relative",
      "--",
      ...staged,
    ]);
    changed = stdout.split("\0").filter(Boolean);
  } catch {
    changed = staged;
  }
  if (!changed.length) return nothing;
  await run(["commit", "-q", "--only", "-m", input.message, "--", ...changed]);
  const commit = (await run(["rev-parse", "HEAD"])).stdout.trim();
  return { ...nothing, commit, files: changed.length };
}

/**
 * Merge a finished epic's branch into the branch it started from, with a
 * merge commit, and leave that branch checked out. On a conflict the merge is
 * undone and the epic branch is checked out again, so nothing is half done.
 */
export async function mergeBranch(
  project: Project,
  input: { branch: string; base: string; message: string },
) {
  if (!BRANCH.test(input.branch) || !BRANCH.test(input.base))
    throw new Error("Unsupported branch name");
  const directory = await realpath(project.path);
  const run = ownerGit(directory);
  const before = (await run(["branch", "--show-current"])).stdout.trim();
  await run(["checkout", "-q", input.base]);
  try {
    await run(["merge", "-q", "--no-ff", "-m", input.message, input.branch]);
  } catch (error) {
    await run(["merge", "--abort"]).catch(() => undefined);
    if (before && before !== input.base)
      await run(["checkout", "-q", before]).catch(() => undefined);
    throw new Error(
      `Could not merge ${input.branch} into ${input.base}: ${String((error as { stderr?: string }).stderr || (error as Error).message).slice(0, 500)}`,
    );
  }
  return { commit: (await run(["rev-parse", "HEAD"])).stdout.trim() };
}
