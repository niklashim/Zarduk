import { expect, it } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  readGuidance,
  writeGuidance,
} from "../apps/server/src/project-guidance.js";

it("creates and updates AGENTS.md without overwriting edits made elsewhere", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-guidance-"));
  const project = { id: "p", name: "P", path: dir };
  const empty = await readGuidance(project);
  expect(empty).toMatchObject({ exists: false, markdown: "" });

  const saved = await writeGuidance(
    project,
    "# Rules\n- Run tests",
    empty.digest,
  );
  expect(readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toBe(
    "# Rules\n- Run tests",
  );

  // Someone edits the file outside the app; a save from the stale view is refused.
  writeFileSync(path.join(dir, "AGENTS.md"), "# Rules\n- Edited in an editor");
  await expect(writeGuidance(project, "# Mine", saved.digest)).rejects.toThrow(
    "changed since you opened it",
  );
  expect(readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toContain(
    "Edited in an editor",
  );

  await expect(
    writeGuidance(
      project,
      "x".repeat(100001),
      (await readGuidance(project)).digest,
    ),
  ).rejects.toThrow("100 KB");
  rmSync(dir, { recursive: true, force: true });
});

it("refuses a symlinked AGENTS.md", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-guidance-"));
  const outside = mkdtempSync(path.join(os.tmpdir(), "zarduk-outside-"));
  writeFileSync(path.join(outside, "secret.md"), "secret");
  symlinkSync(path.join(outside, "secret.md"), path.join(dir, "AGENTS.md"));
  await expect(readGuidance({ id: "p", name: "P", path: dir })).rejects.toThrow(
    "regular file",
  );
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

it("saves in place when the folder doesn't allow creating files", async () => {
  if (process.getuid?.() === 0) return; // root ignores permissions
  const { chmodSync } = await import("node:fs");
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-guidance-"));
  const project = { id: "p", name: "P", path: dir };
  writeFileSync(path.join(dir, "AGENTS.md"), "# Old");
  chmodSync(dir, 0o555); // existing file writable, no new files allowed
  try {
    const current = await readGuidance(project);
    await writeGuidance(project, "# New", current.digest);
    expect(readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toBe("# New");
  } finally {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});
