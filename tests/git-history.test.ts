import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  gitCommit,
  gitHistory,
  linkTasks,
} from "../apps/server/src/git-history.js";
import {
  checkpoint,
  commitChanges,
  mergeBranch,
} from "../apps/server/src/checkpoints.js";
import { mergeChanges } from "../apps/server/src/tasks.js";
import { layoutGraph } from "../packages/shared/src/git-graph.js";
import type { Task } from "../packages/shared/src/types.js";

const task = (value: Partial<Task>) => value as Task;

it("lays a branch and its merge out in two lanes", () => {
  // M merges feature (F) into main (B); both come from A.
  const { rows, lanes } = layoutGraph([
    { hash: "M", parents: ["B", "F"] },
    { hash: "F", parents: ["A"] },
    { hash: "B", parents: ["A"] },
    { hash: "A", parents: [] },
  ]);
  expect(lanes).toBe(2);
  expect(rows[0]).toEqual({
    lane: 0,
    through: [],
    joins: [],
    branches: [0, 1],
  });
  // F sits in the second lane while main passes straight through.
  expect(rows[1]).toEqual({ lane: 1, through: [0], joins: [1], branches: [1] });
  // Main stays in its own lane all the way down.
  expect(rows[2]).toEqual({ lane: 0, through: [1], joins: [0], branches: [0] });
  // Both lanes meet at the shared ancestor.
  expect(rows[3]).toEqual({
    lane: 0,
    through: [],
    joins: [0, 1],
    branches: [],
  });
});

it("keeps a straight history in one lane", () => {
  const { rows, lanes } = layoutGraph([
    { hash: "c", parents: ["b"] },
    { hash: "b", parents: ["a"] },
    { hash: "a", parents: [] },
  ]);
  expect(lanes).toBe(1);
  expect(rows.map((row) => row.lane)).toEqual([0, 0, 0]);
});

it("ties tasks to commits by name, by starting point and by changed files", () => {
  const commit = (
    hash: string,
    date: string,
    subject: string,
    files: string[],
  ) => ({ hash, parents: [], author: "A", date, refs: [], subject, files });
  const commits = [
    commit("c3", "2026-01-03T12:00:00Z", "Unrelated cleanup", ["web/b.ts"]),
    commit("c2", "2026-01-02T12:00:00Z", "Checkout fix", ["web/a.ts"]),
    commit("c1", "2026-01-01T12:00:00Z", "Add cart (TASK-shop-001)", ["x"]),
  ];
  const changes = [{ path: "a.ts", kind: "modified" as const }];
  const { links, pending } = linkTasks(
    commits,
    [
      task({ id: "t1", title: "Cart", reference: "TASK-shop-001", changes }),
      task({
        id: "t2",
        title: "Fix checkout",
        reference: "TASK-shop-002",
        changes,
        state: "completed",
        finishedAt: "2026-01-02T08:00:00Z",
      }),
      task({
        id: "t3",
        title: "Not committed",
        reference: "TASK-shop-003",
        changes: [{ path: "new.ts", kind: "added" }],
        state: "completed",
        finishedAt: "2026-01-03T13:00:00Z",
      }),
    ],
    "web/",
    new Map([["t2", "c1"]]),
  );
  // A named task is not also guessed from its files; TASK-shop-0010 would not match.
  expect(links.c1).toEqual([
    { id: "t1", title: "Cart", reference: "TASK-shop-001", link: "mentioned" },
    expect.objectContaining({ id: "t2", link: "base" }),
  ]);
  expect(links.c2).toEqual([
    expect.objectContaining({ id: "t2", link: "files" }),
  ]);
  expect(links.c3).toBeUndefined();
  expect(pending.map((item) => item.id)).toEqual(["t3"]);
});

it("reads a real repository without listing Zarduk's checkpoints", async () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zarduk-git-")));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Owner",
        GIT_AUTHOR_EMAIL: "o@example.com",
        GIT_COMMITTER_NAME: "Owner",
        GIT_COMMITTER_EMAIL: "o@example.com",
      },
    });
  const project = { id: "p", name: "P", path: dir };
  expect((await gitHistory(project, [])).available).toBe(false);
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "First");
  const saved = await checkpoint(project, true);
  writeFileSync(path.join(dir, "a.txt"), "one\ntwo\n");
  git("commit", "-q", "-am", "Second\n\nBody line");
  writeFileSync(path.join(dir, "b.txt"), "new\n");

  const history = await gitHistory(project, [
    task({ id: "t", title: "T", checkpointRef: saved.ref, changes: [] }),
  ]);
  expect(history).toMatchObject({
    available: true,
    branch: "main",
    more: false,
  });
  expect(history.commits.map((c) => c.subject)).toEqual(["Second", "First"]);
  expect(history.commits[0]).toMatchObject({
    author: "Owner",
    files: ["a.txt"],
    refs: ["HEAD -> main"],
  });
  expect(history.commits[0].parents).toEqual([history.commits[1].hash]);
  expect(history.uncommitted).toEqual(["?? b.txt"]);
  // The task started from "First": its checkpoint was taken on that commit.
  expect(history.links[history.commits[1].hash]).toEqual([
    expect.objectContaining({ id: "t", link: "base" }),
  ]);

  const detail = await gitCommit(project, history.commits[0].hash);
  expect(detail).toMatchObject({
    subject: "Second",
    body: "Body line",
    files: [{ path: "a.txt", added: 1, deleted: 0 }],
    patchTruncated: false,
  });
  expect(detail.patch).toContain("+two");
  await expect(gitCommit(project, "--output=/tmp/x")).rejects.toThrow(
    "Unknown commit",
  );
  await expect(gitCommit(project, "abcdef1")).rejects.toMatchObject({
    status: 404,
  });
  rmSync(dir, { recursive: true, force: true });
});

it("commits only a task's files, leaving other work and ignored files alone", async () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zarduk-git-")));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  const project = { id: "p", name: "P", path: dir };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Owner");
  git("config", "user.email", "o@example.com");
  for (const [file, text] of [
    ["keep.txt", "1\n"],
    ["edit.txt", "1\n"],
    ["gone.txt", "1\n"],
    [".gitignore", "secret.log\n"],
  ])
    writeFileSync(path.join(dir, file), text);
  git("add", ".");
  git("commit", "-q", "-m", "Base");

  // The task edited one file, added one, deleted one and wrote an ignored log.
  writeFileSync(path.join(dir, "edit.txt"), "2\n");
  writeFileSync(path.join(dir, "new.txt"), "n\n");
  rmSync(path.join(dir, "gone.txt"));
  writeFileSync(path.join(dir, "secret.log"), "x\n");
  // Meanwhile the owner has unrelated work, part of it staged.
  writeFileSync(path.join(dir, "keep.txt"), "mine\n");
  writeFileSync(path.join(dir, "staged.txt"), "mine\n");
  git("add", "staged.txt");

  const result = await commitChanges(
    project,
    ["edit.txt", "new.txt", "gone.txt", "secret.log", "never-existed.txt"],
    { message: "Fix it (TASK-p-001)\n\nTask: TASK-p-001", author: "Developer" },
  );
  expect(result.files).toBe(3);
  expect(git("log", "-1", "--format=%an|%s").trim()).toBe(
    "Developer|Fix it (TASK-p-001)",
  );
  expect(
    git("show", "--name-status", "--format=", "HEAD").trim().split("\n").sort(),
  ).toEqual(["A\tnew.txt", "D\tgone.txt", "M\tedit.txt"]);
  // The owner's own work is exactly as it was.
  expect(git("status", "--short").trimEnd().split("\n").sort()).toEqual([
    " M keep.txt",
    "A  staged.txt",
  ]);
  // Zarduk's commit is tied to its task exactly, and nothing is left to commit.
  const history = await gitHistory(project, [
    task({ id: "t", title: "Fix it", commitHash: result.commit!, changes: [] }),
  ]);
  expect(history.links[result.commit!]).toEqual([
    expect.objectContaining({ id: "t", link: "mentioned" }),
  ]);
  expect(
    await commitChanges(project, ["edit.txt"], { message: "x", author: "a" }),
  ).toEqual({ commit: null, files: 0 });
  await expect(
    commitChanges(project, ["../outside.txt"], { message: "x", author: "a" }),
  ).rejects.toThrow("outside the project");
  rmSync(dir, { recursive: true, force: true });
});

it("adds a continued run's changes to the earlier part's", () => {
  expect(
    mergeChanges(
      [
        { path: "a", kind: "added" },
        { path: "b", kind: "added" },
        { path: "c", kind: "modified" },
      ],
      [
        { path: "a", kind: "modified" },
        { path: "b", kind: "deleted" },
        { path: "d", kind: "added" },
      ],
    ),
  ).toEqual([
    { path: "a", kind: "added" },
    { path: "c", kind: "modified" },
    { path: "d", kind: "added" },
  ]);
});

it("holds a commit when the check fails, and keeps an epic on its own branch until merged", async () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zarduk-git-")));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const project = { id: "p", name: "P", path: dir };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Owner");
  git("config", "user.email", "o@example.com");
  writeFileSync(path.join(dir, "a.txt"), "1\n");
  git("add", ".");
  git("commit", "-q", "-m", "Base");
  const base = git("rev-parse", "HEAD");
  const input = { message: "Stage one (TASK-p-001)", author: "Developer" };

  writeFileSync(path.join(dir, "a.txt"), "2\n");
  const held = await commitChanges(project, ["a.txt"], {
    ...input,
    check: "echo tests failed; exit 3",
  });
  expect(held).toMatchObject({
    commit: null,
    check: { passed: false, output: expect.stringContaining("tests failed") },
  });
  expect(git("rev-parse", "HEAD")).toBe(base);

  // The check passes: the commit lands on the epic's branch, not on main.
  const first = await commitChanges(project, ["a.txt"], {
    ...input,
    check: "test -f a.txt",
    branch: "zarduk/epic-p-001",
  });
  expect(first).toMatchObject({
    files: 1,
    base: "main",
    check: { passed: true },
  });
  expect(git("branch", "--show-current")).toBe("zarduk/epic-p-001");
  expect(git("rev-parse", "main")).toBe(base);
  writeFileSync(path.join(dir, "b.txt"), "b\n");
  const second = await commitChanges(project, ["b.txt"], {
    ...input,
    branch: "zarduk/epic-p-001",
  });
  // Already on the branch: nothing new to report as its starting point.
  expect(second.base).toBeUndefined();

  const merged = await mergeBranch(project, {
    branch: "zarduk/epic-p-001",
    base: "main",
    message: "Merge EPIC-p-001: Demo",
  });
  expect(git("branch", "--show-current")).toBe("main");
  expect(git("rev-parse", "HEAD")).toBe(merged.commit);
  expect(git("log", "-1", "--format=%s|%P").split("|")[1].split(" ")).toEqual([
    base,
    second.commit,
  ]);

  // A conflicting merge is undone and leaves you where you were.
  git("checkout", "-q", "-b", "zarduk/epic-p-002");
  writeFileSync(path.join(dir, "a.txt"), "epic\n");
  git("commit", "-q", "-am", "Epic edit");
  git("checkout", "-q", "main");
  writeFileSync(path.join(dir, "a.txt"), "main\n");
  git("commit", "-q", "-am", "Main edit");
  git("checkout", "-q", "zarduk/epic-p-002");
  await expect(
    mergeBranch(project, {
      branch: "zarduk/epic-p-002",
      base: "main",
      message: "Merge",
    }),
  ).rejects.toThrow("Could not merge");
  expect(git("branch", "--show-current")).toBe("zarduk/epic-p-002");
  expect(git("status", "--short")).toBe("");
  await expect(
    commitChanges(project, ["a.txt"], { ...input, branch: "--force" }),
  ).rejects.toThrow("Unsupported branch name");
  rmSync(dir, { recursive: true, force: true });
});
