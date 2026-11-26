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
  private get hostRoot() {
    return path.isAbsolute(this.scope) ? path.resolve(this.scope) : null;
  }
  private relative(folder: string) {
    const relative =
      path.isAbsolute(folder) && this.hostRoot
        ? path.relative(this.hostRoot, folder)
        : folder;
    if (
      folder.split("/").includes("..") ||
      path.isAbsolute(relative) ||
      relative.split("/").includes("..")
    )
      throw Object.assign(
        Error("Choose a folder inside the mounted projects root"),
        { status: 403 },
      );
    return relative;
  }
  async directory(folder = "") {
    const relative = this.relative(folder);
    const root = await realpath(this.root),
      requested = path.resolve(root, relative);
    const actual = await realpath(requested);
    if (actual !== requested || !(await stat(actual)).isDirectory())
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
      try {
        const relative = path.relative(await realpath(this.root), p.path);
        if ((await this.directory(relative)) !== p.path) continue;
      } catch {
        continue;
      }
      if (!this.projects.some((v) => v.id === p.id)) this.projects.push(p);
    }
  }
  async browse(folder = "") {
    const dir = await this.directory(folder);
    const relative = path.relative(await realpath(this.root), dir);
    const folders = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => ({
        name: e.name,
        relativePath: path.join(relative, e.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const hostRoot = this.hostRoot;
    const canSelect = Boolean(relative || hostRoot !== "/");
    return {
      relativePath: relative,
      hostRoot,
      canSelect,
      folders,
      projects: this.projects,
    };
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
      if (this.hostRoot === "/" && dir === (await realpath(this.root)))
        throw Object.assign(
          Error("Choose a project folder below the filesystem root"),
          {
            status: 403,
          },
        );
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
          projects: next.filter((p) => !this.fixed.has(p.id)),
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
