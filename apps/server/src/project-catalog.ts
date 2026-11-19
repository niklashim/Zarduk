import {
  readdir,
  realpath,
  stat,
  readFile,
  writeFile,
  rename,
} from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Project } from "../../../packages/shared/src/types.js";

export class ProjectCatalog {
  private pending: Promise<void> = Promise.resolve();
  private fixed: Set<string>;
  constructor(
    private root: string,
    private projects: Project[],
    private file: string,
    private scope = root,
  ) {
    this.fixed = new Set(projects.map((p) => p.id));
  }
  async directory(relative = "") {
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes(".."))
      throw Object.assign(
        Error("Choose a folder inside the mounted projects root"),
        { status: 403 },
      );
    const root = await realpath(this.root),
      requested = path.resolve(root, relative);
    const actual = await realpath(requested);
    if (
      actual !== requested ||
      (actual !== root && !actual.startsWith(root + path.sep)) ||
      !(await stat(actual)).isDirectory()
    )
      throw Object.assign(
        Error(
          "Project folder must be a real directory inside the mounted projects root",
        ),
        { status: 403 },
      );
    return actual;
  }
  async load() {
    let saved: Project[];
    try {
      const catalog = JSON.parse(await readFile(this.file, "utf8"));
      if (catalog.scope !== this.scope) return;
      saved = catalog.projects;
    } catch (e: any) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    for (const p of saved) {
      const relative = path.relative(await realpath(this.root), p.path);
      try {
        if ((await this.directory(relative)) !== p.path) continue;
      } catch {
        continue;
      }
      if (!this.projects.some((v) => v.id === p.id)) this.projects.push(p);
    }
  }
  async browse(relative = "") {
    const dir = await this.directory(relative);
    const folders = (await readdir(dir, { withFileTypes: true }))
      .filter(
        (e) =>
          e.isDirectory() &&
          !e.name.startsWith(".") &&
          !["node_modules", "dist", "data"].includes(e.name),
      )
      .map((e) => ({
        name: e.name,
        relativePath: path.posix.join(relative.replaceAll("\\", "/"), e.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { relativePath: relative, folders, projects: this.projects };
  }
  async register(relative: string) {
    const previous = this.pending;
    let release!: () => void;
    this.pending = new Promise<void>((r) => {
      release = r;
    });
    await previous;
    try {
      const dir = await this.directory(relative);
      const old = this.projects.find((p) => p.path === dir);
      if (old) return old;
      const project = {
        id:
          "project_" +
          createHash("sha256")
            .update(this.scope + "\n" + dir)
            .digest("hex")
            .slice(0, 16),
        name: path.basename(dir),
        path: dir,
      };
      const next = [...this.projects, project];
      await writeFile(
        this.file + ".tmp",
        JSON.stringify({
          scope: this.scope,
          projects: next.filter(
            (p) =>
              p.path === this.root || p.path.startsWith(this.root + path.sep),
          ),
        }),
        { mode: 0o600 },
      );
      await rename(this.file + ".tmp", this.file);
      this.projects.push(project);
      return project;
    } finally {
      release();
    }
  }
  async archive(id: string) {
    if (this.fixed.has(id))
      throw Object.assign(
        Error("A configured base workspace cannot be archived"),
        { status: 403 },
      );
    const previous = this.pending;
    let release!: () => void;
    this.pending = new Promise<void>((r) => {
      release = r;
    });
    await previous;
    try {
      const index = this.projects.findIndex((p) => p.id === id);
      if (index < 0)
        throw Object.assign(Error("Unknown project"), { status: 404 });
      const next = this.projects.filter((p) => p.id !== id);
      await writeFile(
        this.file + ".tmp",
        JSON.stringify({
          scope: this.scope,
          projects: next.filter((p) => !this.fixed.has(p.id)),
        }),
        { mode: 0o600 },
      );
      await rename(this.file + ".tmp", this.file);
      this.projects.splice(index, 1);
      return { archived: true };
    } finally {
      release();
    }
  }
}
