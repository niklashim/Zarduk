import { expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../apps/server/src/store.js";
import {
  collectNotes,
  decideNote,
  parseNotes,
  suggestions,
  withNote,
} from "../apps/server/src/project-notes.js";
import {
  fileOperation,
  listDocs,
  listFolder,
  readDoc,
  readDocImage,
  readFileText,
  writeFileText,
} from "../apps/server/src/project-docs.js";
import { resolvePath } from "../apps/web/src/markdown-view.js";
import type { Task } from "../packages/shared/src/types.js";

it("reads at most two project notes from the end of a report", () => {
  expect(
    parseNotes(
      "Fixed the bug.\n\nPROJECT NOTES:\n- Tests run with `npm test` from the repo root.\n- API routes live in src/routes.\n- A third one is ignored.\n\nDone.",
    ),
  ).toEqual([
    "Tests run with `npm test` from the repo root.",
    "API routes live in src/routes.",
  ]);
  expect(parseNotes("All good, nothing to add.")).toEqual([]);
  expect(parseNotes("PROJECT NOTES:\n- none")).toEqual([]);
  expect(
    parseNotes("PROJECT NOTES:\nI did not learn anything.\n- late"),
  ).toEqual([]);
  // A credential never becomes a note.
  expect(
    parseNotes("PROJECT NOTES:\n- The api_key = abcdefghijklmnop1234 works"),
  ).toEqual([]);
});

it("offers each new note once and adds accepted ones under one heading", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-notes-"));
  const store = new Store(path.join(dir, "db.sqlite"));
  const task = (result: string) =>
    ({
      id: "t1",
      projectId: "p",
      reference: "TASK-p-001",
      result,
      assignment: { instanceName: "Developer" },
    }) as Task;
  const report =
    "PROJECT NOTES:\n- Tests run with npm test.\n- Routes live in src/routes.";
  // The first note is already in AGENTS.md, so only the second is new.
  expect(
    collectNotes(store, task(report), "# Rules\n- Tests run with `npm test`."),
  ).toBe(1);
  expect(collectNotes(store, task(report), "")).toBe(1);
  expect(collectNotes(store, task(report), "")).toBe(0);
  const [first] = suggestions(store, "p");
  expect(first).toMatchObject({ agent: "Developer", reference: "TASK-p-001" });
  // A decided note is not suggested again by a later task.
  decideNote(store, "p", first.id);
  expect(collectNotes(store, task(`PROJECT NOTES:\n- ${first.text}`), "")).toBe(
    0,
  );

  const once = withNote("# Rules\n- Be kind\n", "Tests run with npm test.");
  expect(once).toBe(
    "# Rules\n- Be kind\n\n## Learned from tasks\n\n- Tests run with npm test.\n",
  );
  expect(withNote(once + "\n## Later\ntext\n", "Second.")).toBe(
    "# Rules\n- Be kind\n\n## Learned from tasks\n\n- Tests run with npm test.\n- Second.\n\n## Later\ntext\n",
  );
  expect(withNote("", "Only.")).toBe("## Learned from tasks\n\n- Only.\n");
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

it("lists, reads and edits project files without leaving the project", async () => {
  const outside = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "zarduk-out-")),
  );
  writeFileSync(path.join(outside, "secret.md"), "outside");
  const dir = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "zarduk-files-")),
  );
  const project = { id: "p", name: "P", path: dir };
  mkdirSync(path.join(dir, "docs"));
  mkdirSync(path.join(dir, "src"));
  mkdirSync(path.join(dir, "node_modules/x"), { recursive: true });
  mkdirSync(path.join(dir, ".git"));
  writeFileSync(path.join(dir, "README.md"), "# Hi\n");
  writeFileSync(path.join(dir, "CHANGELOG.md"), "log");
  writeFileSync(path.join(dir, "docs/guide.md"), "guide");
  writeFileSync(path.join(dir, "node_modules/x/README.md"), "dep");
  writeFileSync(path.join(dir, "src/app.ts"), "export const a = 1;\n");
  writeFileSync(path.join(dir, ".env"), "TOKEN=1");
  writeFileSync(path.join(dir, "logo.png"), Buffer.from([0x89, 0x50, 0, 1]));
  symlinkSync(path.join(outside, "secret.md"), path.join(dir, "link.md"));
  symlinkSync(outside, path.join(dir, "linked"));

  expect(await listDocs(project)).toEqual([
    "README.md",
    "CHANGELOG.md",
    "docs/guide.md",
  ]);
  // No .git, no .env, no links; folders first.
  expect((await listFolder(project, "")).map((e) => e.name)).toEqual([
    "docs",
    "node_modules",
    "src",
    "CHANGELOG.md",
    "logo.png",
    "README.md",
  ]);
  expect((await readDoc(project, "README.md")).markdown).toBe("# Hi\n");
  expect((await readDocImage(project, "logo.png")).type).toBe("image/png");
  for (const bad of [
    "link.md",
    "linked/secret.md",
    "../" + path.basename(outside) + "/secret.md",
    "/etc/hosts",
    ".env",
    "missing.md",
  ]) {
    await expect(readFileText(project, bad)).rejects.toMatchObject({
      status: 404,
    });
    await expect(listFolder(project, "linked")).rejects.toMatchObject({
      status: 404,
    });
  }
  await expect(readDoc(project, "src/app.ts")).rejects.toMatchObject({
    status: 404,
  });
  expect(await readFileText(project, "logo.png")).toMatchObject({
    binary: true,
    image: true,
  });

  const opened = await readFileText(project, "src/app.ts");
  expect(opened).toMatchObject({
    text: "export const a = 1;\n",
    editable: true,
  });
  const saved = await writeFileText(
    project,
    "src/app.ts",
    "export const a = 2;\n",
    opened.digest!,
  );
  expect(readFileSync(path.join(dir, "src/app.ts"), "utf8")).toBe(
    "export const a = 2;\n",
  );
  // A second save from the stale view is refused; the newer content stays.
  await expect(
    writeFileText(project, "src/app.ts", "stale", opened.digest!),
  ).rejects.toMatchObject({ status: 409 });
  await writeFileText(
    project,
    "src/app.ts",
    "export const a = 3;\n",
    saved.digest,
  );
  await expect(
    writeFileText(project, "link.md", "x", saved.digest),
  ).rejects.toMatchObject({ status: 404 });
  expect(readFileSync(path.join(outside, "secret.md"), "utf8")).toBe("outside");
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

it("resolves links between documents inside the project only", () => {
  expect(resolvePath("docs/guide/intro.md", "../img/a.png")).toBe(
    "docs/img/a.png",
  );
  expect(resolvePath("README.md", "./docs/setup.md")).toBe("docs/setup.md");
  expect(resolvePath("docs/a.md", "/LICENSE")).toBe("LICENSE");
  expect(resolvePath("README.md", "../outside.md")).toBeUndefined();
});

it("creates, renames and deletes files only inside the project", async () => {
  const outside = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "zarduk-out-")),
  );
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zarduk-ops-")));
  const project = { id: "p", name: "P", path: dir };
  symlinkSync(outside, path.join(dir, "linked"));
  writeFileSync(path.join(dir, "a.txt"), "a");

  expect(
    await fileOperation(project, { op: "create", path: "src/new/notes.md" }),
  ).toEqual({
    path: "src/new/notes.md",
  });
  expect(readFileSync(path.join(dir, "src/new/notes.md"), "utf8")).toBe("");
  await expect(
    fileOperation(project, { op: "create", path: "a.txt" }),
  ).rejects.toMatchObject({ status: 409 });
  for (const bad of [
    "../escape.txt",
    "/tmp/escape.txt",
    "linked/escape.txt",
    ".git/hooks/pre-commit",
    ".env",
    "folder/",
    "",
  ])
    await expect(
      fileOperation(project, { op: "create", path: bad }),
    ).rejects.toThrow();
  expect(existsSync(path.join(outside, "escape.txt"))).toBe(false);

  expect(
    await fileOperation(project, {
      op: "rename",
      path: "a.txt",
      to: "docs/b.txt",
    }),
  ).toEqual({ path: "docs/b.txt" });
  expect(readFileSync(path.join(dir, "docs/b.txt"), "utf8")).toBe("a");
  // Renaming never overwrites, and never moves a file out of the project.
  await expect(
    fileOperation(project, {
      op: "rename",
      path: "docs/b.txt",
      to: "src/new/notes.md",
    }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    fileOperation(project, {
      op: "rename",
      path: "docs/b.txt",
      to: "linked/b.txt",
    }),
  ).rejects.toThrow();
  await fileOperation(project, { op: "delete", path: "docs/b.txt" });
  expect(existsSync(path.join(dir, "docs/b.txt"))).toBe(false);
  await expect(
    fileOperation(project, { op: "delete", path: "linked" }),
  ).rejects.toMatchObject({ status: 404 });
  expect(existsSync(outside)).toBe(true);
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});
