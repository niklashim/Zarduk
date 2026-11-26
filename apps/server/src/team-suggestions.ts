import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export type TeamSuggestion = { key: string; reason: string };

const has = (deps: Set<string>, names: string[]) =>
  names.find((n) => deps.has(n));

/**
 * Suggest compact local agents from a project's marker files. Pure: takes the
 * top-level file names, the `.github/workflows` presence and declared
 * dependency names, so it can be tested without a filesystem.
 */
export function suggestTeam(input: {
  files: string[];
  dependencies: string[];
  workflows: boolean;
}): TeamSuggestion[] {
  const files = new Set(input.files.map((f) => f.toLowerCase()));
  const deps = new Set(input.dependencies.map((d) => d.toLowerCase()));
  const out: TeamSuggestion[] = [];
  const add = (key: string, reason: string) => {
    if (!out.some((s) => s.key === key)) out.push({ key, reason });
  };
  const ui = has(deps, [
    "react",
    "next",
    "vue",
    "nuxt",
    "svelte",
    "@sveltejs/kit",
    "@angular/core",
    "solid-js",
    "astro",
  ]);
  if (ui) add("frontend_developer", `package.json uses ${ui}`);
  if (ui || has(deps, ["tailwindcss"]) || files.has("tailwind.config.js"))
    add("ui_designer", ui ? `${ui} user interface` : "Tailwind styling");
  const server = has(deps, [
    "express",
    "fastify",
    "@nestjs/core",
    "koa",
    "hono",
    "django",
    "flask",
    "fastapi",
    "prisma",
    "@prisma/client",
    "sequelize",
    "typeorm",
    "sqlalchemy",
  ]);
  if (server) add("backend_developer", `uses ${server}`);
  for (const [file, label] of [
    ["go.mod", "Go module"],
    ["cargo.toml", "Rust crate"],
    ["pom.xml", "Maven project"],
    ["build.gradle", "Gradle project"],
    ["build.gradle.kts", "Gradle project"],
    ["gemfile", "Ruby project"],
    ["composer.json", "PHP project"],
  ] as const)
    if (files.has(file)) add("backend_developer", label);
  for (const file of [
    "dockerfile",
    "compose.yaml",
    "compose.yml",
    "docker-compose.yml",
    "docker-compose.yaml",
  ])
    if (files.has(file)) add("devops_engineer", `has ${file}`);
  if (input.workflows) add("devops_engineer", "has CI workflows");
  if (files.has("terraform") || [...files].some((f) => f.endsWith(".tf")))
    add("devops_engineer", "has Terraform");
  if (
    files.has("docs") ||
    files.has("mkdocs.yml") ||
    files.has("docusaurus.config.js")
  )
    add("technical_writer", "has a docs site or docs folder");
  if (
    has(deps, [
      "passport",
      "next-auth",
      "@auth/core",
      "jsonwebtoken",
      "bcrypt",
      "django-allauth",
    ])
  )
    add("security_reviewer", "handles authentication");
  return out;
}

/** Read the marker files of a project folder (names and dependency lists only). */
export async function suggestTeamFor(directory: string) {
  const files = await readdir(directory).catch(() => [] as string[]);
  const dependencies: string[] = [];
  try {
    const pkg = JSON.parse(
      await readFile(path.join(directory, "package.json"), "utf8"),
    );
    for (const field of ["dependencies", "devDependencies"])
      dependencies.push(...Object.keys(pkg[field] || {}));
  } catch {
    /* no package.json */
  }
  for (const file of ["requirements.txt", "pyproject.toml"]) {
    const text = await readFile(path.join(directory, file), "utf8").catch(
      () => "",
    );
    // Package names at line starts or inside quoted dependency lists.
    for (const m of text.matchAll(
      /(?:^|["'\s])([A-Za-z][\w.-]+)\s*(?:[=<>~!\[;"']|$)/gm,
    ))
      dependencies.push(m[1]);
  }
  const workflows =
    (
      await readdir(path.join(directory, ".github", "workflows")).catch(
        () => [] as string[],
      )
    ).length > 0;
  return suggestTeam({ files, dependencies, workflows });
}
