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
  draftGuidance,
  draftGuidanceFrom,
  readGuidance,
  writeGuidance,
} from "../apps/server/src/project-guidance.js";
import { containsSecrets } from "../packages/shared/src/secrets.js";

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

it("drafts a starter AGENTS.md from the commands the project really has", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-guidance-"));
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      scripts: { test: "vitest run", lint: "eslint .", dev: "vite" },
    }),
  );
  writeFileSync(path.join(dir, "pnpm-lock.yaml"), "");
  writeFileSync(path.join(dir, "tsconfig.json"), "{}");
  writeFileSync(path.join(dir, "Makefile"), "VERSION := 1\nbuild:\n\ttrue\n");
  const { markdown } = await draftGuidance({
    id: "p",
    name: "Shop",
    path: dir,
  });
  expect(markdown).toContain("# Working in Shop");
  expect(markdown).toContain("Stack: TypeScript (pnpm).");
  expect(markdown).toContain("- Test: `pnpm test`");
  expect(markdown).toContain("- Lint: `pnpm run lint`");
  expect(markdown).toContain("- Make build: `make build`");
  // Only commands that exist are listed, and the result can be saved as is.
  expect(markdown).not.toContain("Type check");
  expect(markdown).not.toContain("VERSION");
  expect(containsSecrets(markdown)).toBe(false);
  expect(markdown.length).toBeLessThan(2000);
  rmSync(dir, { recursive: true, force: true });
});

it("drafts Python and Go commands and leaves a placeholder for unknown projects", () => {
  const facts = { name: "X", scripts: [], makeTargets: [], python: "" };
  const python = draftGuidanceFrom({
    ...facts,
    files: ["pyproject.toml", "tests"],
    python: "[tool.ruff]\nline-length = 100",
  });
  expect(python).toContain("- Test: `pytest`");
  expect(python).toContain("- Lint: `ruff check .`");
  expect(draftGuidanceFrom({ ...facts, files: ["go.mod"] })).toContain(
    "- Test: `go test ./...`",
  );
  expect(draftGuidanceFrom({ ...facts, files: ["notes.txt"] })).toContain(
    "(Add the commands that test, lint and build this project.)",
  );
});
