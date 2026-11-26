import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkpoint,
  restoreCheckpoint,
} from "../apps/server/src/checkpoints.js";

it("reverts exactly one task's changes from its checkpoint and saves an undo point", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-revert-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      {
        cwd: dir,
      },
    ).toString();
  git("init", "-q");
  writeFileSync(path.join(dir, "a.txt"), "v1");
  writeFileSync(path.join(dir, "b.txt"), "keep");
  writeFileSync(path.join(dir, "untouched.txt"), "owner edit");
  git("add", ".");
  git("commit", "-qm", "init");
  const project = { id: "p", name: "P", path: dir };
  const { ref } = await checkpoint(project, true);

  // The task's run: modify a, delete b, add c. The owner also edits another file.
  writeFileSync(path.join(dir, "a.txt"), "v2");
  rmSync(path.join(dir, "b.txt"));
  writeFileSync(path.join(dir, "c.txt"), "new");
  writeFileSync(path.join(dir, "untouched.txt"), "owner edit 2");

  const result = await restoreCheckpoint(project, ref, [
    { path: "a.txt", kind: "modified" },
    { path: "b.txt", kind: "deleted" },
    { path: "c.txt", kind: "added" },
  ]);
  expect(result.restored).toBe(3);
  expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("v1");
  expect(readFileSync(path.join(dir, "b.txt"), "utf8")).toBe("keep");
  expect(existsSync(path.join(dir, "c.txt"))).toBe(false);
  // Files outside the task's change list are never touched.
  expect(readFileSync(path.join(dir, "untouched.txt"), "utf8")).toBe(
    "owner edit 2",
  );
  // The pre-revert state is kept as its own checkpoint.
  expect(git("show", `${result.undoRef}:a.txt`)).toBe("v2");

  await expect(
    restoreCheckpoint(project, ref, [{ path: "../escape.txt", kind: "added" }]),
  ).rejects.toThrow("outside the project");
  await expect(
    restoreCheckpoint(project, "refs/heads/main", [
      { path: "a.txt", kind: "modified" },
    ]),
  ).rejects.toThrow("Unknown checkpoint");
  rmSync(dir, { recursive: true, force: true });
});
