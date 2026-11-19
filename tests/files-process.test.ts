import { afterEach, expect, it } from "vitest";
import { mkdtemp, writeFile, rm, symlink, realpath } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { snapshotFiles, fileChanges } from "../apps/server/src/files.js";
import { startProcess, stopProcess } from "../apps/server/src/process.js";
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
it("compares actual contents, including pre-existing untracked and deleted files", async () => {
  const root = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "studio-files-")),
  );
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const project = { id: "test", name: "Test", path: root };
  await writeFile(path.join(root, "existing.gd"), "one");
  await writeFile(path.join(root, "deleted.gd"), "gone");
  const before = await snapshotFiles(project);
  await writeFile(path.join(root, "existing.gd"), "two");
  await writeFile(path.join(root, "new.gd"), "new");
  await rm(path.join(root, "deleted.gd"));
  expect(fileChanges(before, await snapshotFiles(project))).toEqual([
    { path: "deleted.gd", kind: "deleted" },
    { path: "existing.gd", kind: "modified" },
    { path: "new.gd", kind: "added" },
  ]);
  await symlink("/tmp", path.join(root, "escape"));
  await expect(snapshotFiles(project)).rejects.toThrow("Symlinks");
});
it("cancellation terminates the real subprocess and its descendant", async () => {
  const childCode = `setInterval(()=>{},1000)`;
  const parentCode = `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'}); console.log(c.pid); setInterval(()=>{},1000)`;
  const child = startProcess(process.execPath, ["-e", parentCode], {
    cwd: os.tmpdir(),
    env: process.env,
  });
  cleanup.push(() => stopProcess(child));
  const [chunk] = await once(child.stdout!, "data");
  const descendant = Number(String(chunk).trim());
  expect(descendant).toBeGreaterThan(0);
  const exited = once(child, "close");
  await stopProcess(child, 300);
  await exited;
  expect(() => process.kill(child.pid!, 0)).toThrow();
  await expect
    .poll(
      () => {
        try {
          process.kill(descendant, 0);
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 3000 },
    )
    .toBe(false);
});
