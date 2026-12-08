import { createHash } from "node:crypto";
import {
  lstat,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Project } from "../../../packages/shared/src/types.js";

/** Agents read this much of AGENTS.md (see instanceDefinition). */
export const GUIDANCE_READ_CHARS = 12000;
export const GUIDANCE_MAX_BYTES = 100000;

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

async function guidancePath(project: Project) {
  const dir = await realpath(project.path);
  return path.join(dir, "AGENTS.md");
}

/** The project's shared agent guidance, with a digest for safe saving. */
export async function readGuidance(project: Project) {
  const file = await guidancePath(project);
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink())
      throw Object.assign(Error("AGENTS.md must be a regular file"), {
        status: 409,
      });
    const markdown = await readFile(file, "utf8");
    return { exists: true, markdown, digest: digest(markdown) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { exists: false, markdown: "", digest: digest("") };
    throw error;
  }
}

/**
 * Save AGENTS.md only if it still matches what the owner opened, so an edit
 * made elsewhere (an editor, an agent run, another tab) is never overwritten.
 */
export async function writeGuidance(
  project: Project,
  markdown: string,
  expectedDigest: string,
) {
  if (Buffer.byteLength(markdown) > GUIDANCE_MAX_BYTES)
    throw Object.assign(Error("AGENTS.md is limited to 100 KB"), {
      status: 413,
    });
  const current = await readGuidance(project);
  if (current.digest !== expectedDigest)
    throw Object.assign(
      Error(
        "AGENTS.md changed since you opened it. Reload to see the latest version.",
      ),
      { status: 409 },
    );
  const file = await guidancePath(project);
  try {
    // Write a temporary file and swap it in, so a crash never leaves half a
    // file behind.
    await writeFile(file + ".zarduk-tmp", markdown, { mode: 0o644 });
    await rename(file + ".zarduk-tmp", file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // Some mounts let the worker edit existing files but not create new ones
    // in the folder (host/container user mismatch): write the file in place.
    if (code !== "EACCES" && code !== "EPERM") throw error;
    await rm(file + ".zarduk-tmp", { force: true }).catch(() => undefined);
    await writeFile(file, markdown);
  }
  return { exists: true, markdown, digest: digest(markdown) };
}

export type GuidanceFacts = {
  name: string;
  /** Top-level file and folder names. */
  files: string[];
  /** Names of package.json scripts. */
  scripts: string[];
  /** Makefile target names. */
  makeTargets: string[];
  /** Text of pyproject.toml and requirements files, for tool detection. */
  python: string;
};

/**
 * A starter AGENTS.md built from what the project folder shows: the commands
 * that exist and a few short rules. No model is involved, so nothing is
 * invented; the owner reviews and edits it before saving. Kept short because
 * every agent reads it on every task.
 */
export function draftGuidanceFrom(facts: GuidanceFacts) {
  const files = new Set(facts.files.map((f) => f.toLowerCase()));
  const scripts = new Set(facts.scripts);
  const commands: string[] = [];
  const stack: string[] = [];
  const add = (label: string, command: string) =>
    commands.push(`- ${label}: \`${command}\``);
  if (files.has("package.json")) {
    const pm = files.has("pnpm-lock.yaml")
      ? "pnpm"
      : files.has("yarn.lock")
        ? "yarn"
        : files.has("bun.lockb") || files.has("bun.lock")
          ? "bun"
          : "npm";
    const run = (script: string) =>
      script === "test" ? `${pm} test` : `${pm} run ${script}`;
    stack.push(
      `${files.has("tsconfig.json") ? "TypeScript" : "JavaScript"} (${pm})`,
    );
    for (const [label, names] of [
      ["Test", ["test", "test:unit"]],
      ["Type check", ["typecheck", "type-check", "check-types", "tsc"]],
      ["Lint", ["lint"]],
      ["Format", ["format", "prettier"]],
      ["Build", ["build"]],
      ["All checks", ["check", "verify", "ci"]],
    ] as const) {
      const script = names.find((name) => scripts.has(name));
      if (script) add(label, run(script));
    }
  }
  if (
    files.has("pyproject.toml") ||
    files.has("requirements.txt") ||
    files.has("setup.py")
  ) {
    stack.push("Python");
    if (/\bpytest\b/i.test(facts.python) || files.has("tests"))
      add("Test", "pytest");
    if (/\bruff\b/i.test(facts.python)) add("Lint", "ruff check .");
    if (/\bmypy\b/i.test(facts.python)) add("Type check", "mypy .");
  }
  if (files.has("go.mod")) {
    stack.push("Go");
    add("Test", "go test ./...");
    add("Vet", "go vet ./...");
  }
  if (files.has("cargo.toml")) {
    stack.push("Rust");
    add("Test", "cargo test");
    add("Lint", "cargo clippy");
  }
  if (files.has("pom.xml")) {
    stack.push("Java (Maven)");
    add("Test", "mvn test");
  }
  if (files.has("build.gradle") || files.has("build.gradle.kts")) {
    stack.push("Gradle");
    add("Test", files.has("gradlew") ? "./gradlew test" : "gradle test");
  }
  if (files.has("gemfile")) stack.push("Ruby");
  if (files.has("composer.json")) stack.push("PHP");
  for (const target of ["test", "lint", "build", "check"])
    if (facts.makeTargets.includes(target))
      add(`Make ${target}`, `make ${target}`);
  const folders = ["src", "app", "apps", "packages", "lib", "tests", "docs"]
    .filter((name) => files.has(name))
    .map((name) => `\`${name}/\``);
  return [
    `# Working in ${facts.name}`,
    [
      stack.length ? `Stack: ${stack.join(", ")}.` : "",
      folders.length ? `Main folders: ${folders.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    "## Commands",
    commands.length
      ? commands.join("\n")
      : "- (Add the commands that test, lint and build this project.)",
    "Run the checks that cover your change before you finish, and report the result. If a command is unavailable to you, say so.",
    "## Conventions",
    [
      "- Read the surrounding code first and match its naming, formatting and patterns.",
      "- Keep changes small and inside the task. Don't reformat or rename unrelated code.",
      "- Add or update tests next to the behaviour you change.",
      "- Don't add a dependency for something small; say why when you do add one.",
    ].join("\n"),
    "## Don't",
    [
      "- Don't read or print `.env` files, keys or credentials.",
      "- Don't commit, push, deploy or delete files unless the task says so.",
      "- Don't edit generated output (`dist/`, `build/`, lock files) by hand.",
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n")
    .concat("\n");
}

/** Read the facts for a starter AGENTS.md from the project folder. */
export async function draftGuidance(project: Project) {
  const dir = await realpath(project.path);
  const read = (file: string) =>
    lstat(path.join(dir, file))
      .then((info) =>
        info.isFile() && info.size <= 500000
          ? readFile(path.join(dir, file), "utf8")
          : "",
      )
      .catch(() => "");
  const files = await readdir(dir).catch(() => [] as string[]);
  let scripts: string[] = [];
  try {
    scripts = Object.keys(JSON.parse(await read("package.json")).scripts || {});
  } catch {
    /* no package.json, or not JSON */
  }
  const makeTargets = [
    ...(await read("Makefile")).matchAll(/^([A-Za-z][\w-]*):(?!=)/gm),
  ].map((m) => m[1]);
  const python = (
    await Promise.all(
      ["pyproject.toml", "requirements.txt", "requirements-dev.txt"].map(read),
    )
  ).join("\n");
  return {
    markdown: draftGuidanceFrom({
      name: project.name,
      files,
      scripts: scripts.filter((name) => /^[\w:.-]{1,60}$/.test(name)),
      makeTargets,
      python,
    }),
  };
}
