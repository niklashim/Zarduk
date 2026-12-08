import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Project, Task } from "../../../packages/shared/src/types.js";
import type {
  GitCommit,
  GitHistory,
  GitTaskLink,
} from "../../../packages/shared/src/git-graph.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import { projectPath } from "./files.js";

const exec = promisify(execFile);
const FIELD = "\x1f";
const RECORD = "\x1e";

/**
 * Read-only Git for the history view. Studio only reads the project (its
 * mount is read-only), and the repository's own configuration is not trusted:
 * hooks, pagers, file-system monitors, signature checks, external diff tools
 * and text converters are all switched off, so viewing history never runs a
 * program the repository names.
 */
async function git(cwd: string, args: string[], maxBuffer = 8 * 1024 * 1024) {
  const { stdout } = await exec(
    "git",
    [
      "-c",
      `safe.directory=${cwd}`,
      "-c",
      "safe.directory=*",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.pager=cat",
      "-c",
      "log.showSignature=false",
      "--no-pager",
      ...args,
    ],
    {
      cwd,
      timeout: 15000,
      maxBuffer,
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        LC_ALL: "C",
      },
    },
  );
  return stdout;
}

const refNames = (decoration: string) =>
  decoration
    .split(", ")
    .map((name) => name.trim())
    // Zarduk's own checkpoints are not branches the owner made.
    .filter((name) => name && !name.includes("refs/studio/"));

/** Parse `git log` output written with the record and field separators. */
export function parseLog(output: string): (GitCommit & { body: string })[] {
  return output
    .split(RECORD)
    .map((record) => record.replace(/^\n+/, ""))
    .filter(Boolean)
    .map((record) => {
      const [hash, parents, author, date, decoration, subject, body, files] =
        record.split(FIELD);
      return {
        hash,
        parents: parents ? parents.split(" ") : [],
        author,
        date,
        refs: refNames(decoration || ""),
        subject: subject || "",
        body: body || "",
        files: (files || "")
          .split("\n")
          .map((file) => file.trim())
          .filter(Boolean),
      };
    });
}

const link = (task: Task, kind: GitTaskLink["link"]): GitTaskLink => ({
  id: task.id,
  reference: task.reference,
  title: task.title,
  link: kind,
  ...(task.assignment?.instanceName
    ? { agent: task.assignment.instanceName }
    : {}),
  ...(task.finishedAt ? { finishedAt: task.finishedAt } : {}),
  ...(task.startedAt && task.finishedAt
    ? {
        durationMs: Math.max(
          0,
          Date.parse(task.finishedAt) - Date.parse(task.startedAt),
        ),
      }
    : {}),
});

/**
 * Tie tasks to commits. Agents leave their edits uncommitted, so there is no
 * recorded link; these three are derived, in order of certainty:
 * the commit message names the task or its epic; the commit is the one the
 * task started from; or it is the first commit after the task finished that
 * touches a file the task changed.
 */
export function linkTasks(
  commits: (GitCommit & { body?: string })[],
  tasks: Task[],
  /** Project folder inside the repository ("" at its root), with a trailing slash. */
  prefix: string,
  /** Commit each task's pre-run checkpoint was taken on, by task ID. */
  bases: Map<string, string>,
) {
  const links: Record<string, GitTaskLink[]> = {};
  const pending: GitTaskLink[] = [];
  const add = (hash: string, value: GitTaskLink) => {
    const list = (links[hash] ||= []);
    if (!list.some((item) => item.id === value.id && item.link === value.link))
      list.push(value);
  };
  const oldestFirst = [...commits].reverse();
  for (const task of tasks) {
    const base = bases.get(task.id);
    if (base && commits.some((c) => c.hash === base))
      add(base, link(task, "base"));
    let found = false;
    // Zarduk made this commit for the task: the one exact link.
    if (task.commitHash && commits.some((c) => c.hash === task.commitHash)) {
      add(task.commitHash, link(task, "mentioned"));
      found = true;
    }
    if (task.reference) {
      const name = new RegExp(
        `(^|[^\\w-])${task.reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`,
        "i",
      );
      for (const commit of commits)
        if (name.test(`${commit.subject}\n${commit.body || ""}`)) {
          add(commit.hash, link(task, "mentioned"));
          found = true;
        }
    }
    if (found || !task.changes?.length || !task.finishedAt || task.revertedAt)
      continue;
    const paths = new Set(task.changes.map((change) => prefix + change.path));
    const finished = Date.parse(task.finishedAt);
    const commit = oldestFirst.find(
      (c) =>
        Date.parse(c.date) >= finished && c.files.some((f) => paths.has(f)),
    );
    if (commit) add(commit.hash, link(task, "files"));
    else if (task.state === "completed") pending.push(link(task, "files"));
  }
  return { links, pending };
}

export async function gitHistory(
  project: Project,
  tasks: Task[],
  limit = 200,
  commitMode: GitHistory["commitMode"] = "off",
): Promise<GitHistory> {
  // Held for review, or a commit that could not be made: both need the owner.
  const review = tasks
    .filter(
      (task) =>
        task.state === "completed" &&
        !task.revertedAt &&
        (task.commitState === "pending" || task.commitState === "failed"),
    )
    .slice(0, 100)
    .map((task) => ({
      ...link(task, "files"),
      files: task.changes.slice(0, 30).map((change) => change.path),
      failed: task.commitState === "failed",
      ...(task.commitCheck ? { check: task.commitCheck } : {}),
    }));
  let cwd: string;
  let prefix: string;
  try {
    cwd = await projectPath(project);
    prefix = (await git(cwd, ["rev-parse", "--show-prefix"])).trim();
  } catch {
    return {
      available: false,
      branch: null,
      uncommitted: [],
      commits: [],
      more: false,
      links: {},
      pending: [],
      commitMode,
      review: [],
    };
  }
  const format = ["%H", "%P", "%an", "%aI", "%D", "%s", "%b", ""].join(FIELD);
  const [log, branch, status, checkpoints] = await Promise.all([
    // HEAD plus every branch, tag and remote branch; Zarduk's checkpoint refs
    // are left out. An empty repository has no HEAD yet.
    git(cwd, [
      "log",
      "--date-order",
      "--no-show-signature",
      `--max-count=${limit + 1}`,
      "--name-only",
      `--format=${RECORD}${format}`,
      "--branches",
      "--tags",
      "--remotes",
      "HEAD",
      "--",
    ]).catch(() => ""),
    git(cwd, ["branch", "--show-current"]).catch(() => ""),
    git(cwd, ["status", "--short", "--", "."]).catch(() => ""),
    git(cwd, [
      "for-each-ref",
      "--format=%(refname) %(parent)",
      "refs/studio/checkpoints",
    ]).catch(() => ""),
  ]);
  const all = parseLog(log);
  const commits = all.slice(0, limit);
  const parentOf = new Map(
    checkpoints
      .split("\n")
      .map((line) => line.trim().split(" "))
      .filter((parts) => parts.length >= 2)
      .map(([ref, parent]) => [ref, parent] as const),
  );
  const bases = new Map<string, string>();
  for (const task of tasks) {
    const parent = task.checkpointRef && parentOf.get(task.checkpointRef);
    if (parent) bases.set(task.id, parent);
  }
  const { links, pending } = linkTasks(commits, tasks, prefix, bases);
  const uncommitted = status
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);
  return {
    available: true,
    branch: branch.trim() || "(detached)",
    uncommitted: uncommitted.slice(0, 200),
    commits: commits.map(({ body: _body, ...commit }) => ({
      ...commit,
      author: redactSecrets(commit.author),
      subject: redactSecrets(commit.subject),
      files: commit.files.slice(0, 50),
    })),
    more: all.length > limit,
    links,
    // Only meaningful while their edits can still be in the working tree.
    pending: uncommitted.length
      ? pending.filter((p) => !review.some((r) => r.id === p.id)).slice(0, 50)
      : [],
    commitMode,
    review,
  };
}

const PATCH_LIMIT = 300_000;

/** One commit in full: message, per-file line counts and the patch. */
export async function gitCommit(project: Project, hash: string) {
  if (!/^[0-9a-f]{7,64}$/.test(hash))
    throw Object.assign(Error("Unknown commit"), { status: 400 });
  const cwd = await projectPath(project);
  const safe = ["--no-show-signature", "--no-ext-diff", "--no-textconv"];
  try {
    const [head, stat, patch] = await Promise.all([
      git(cwd, [
        "show",
        "--no-patch",
        ...safe,
        `--format=${["%H", "%P", "%an", "%aI", "%D", "%s", "%b", ""].join(FIELD)}`,
        hash,
        "--",
      ]),
      git(cwd, ["show", "--numstat", "--format=", ...safe, hash, "--"]),
      git(
        cwd,
        ["show", "--patch", "--no-color", "--format=", ...safe, hash, "--"],
        64 * 1024 * 1024,
      ).catch(() => ""),
    ]);
    const [commit] = parseLog(head);
    if (!commit) throw Error("Unknown commit");
    const { files: _files, ...rest } = commit;
    return {
      ...rest,
      author: redactSecrets(rest.author),
      subject: redactSecrets(rest.subject),
      body: redactSecrets(rest.body.trim()),
      files: stat
        .split("\n")
        .filter(Boolean)
        .slice(0, 500)
        .map((line) => {
          const [added, deleted, ...name] = line.split("\t");
          return {
            path: name.join("\t"),
            // "-" marks a binary file.
            added: added === "-" ? null : Number(added),
            deleted: deleted === "-" ? null : Number(deleted),
          };
        }),
      patch: redactSecrets(patch.slice(0, PATCH_LIMIT)),
      patchTruncated: patch.length > PATCH_LIMIT,
    };
  } catch (error) {
    if ((error as { status?: number }).status) throw error;
    throw Object.assign(Error("Unknown commit"), { status: 404 });
  }
}
