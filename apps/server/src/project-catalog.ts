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

/** Host folders shared one by one through the native bridge ("Folders on this Mac"). */
export type SharedMounts = {
  /** Registry written by the host bridge (read-only in the containers). */
  registry: string;
  /** Container directory that holds one bind mount per shared folder. */
  mountRoot: string;
};
export type SharedFolder = {
  id: string;
  name: string;
  hostPath: string;
  containerPath: string;
  mounted: boolean;
  projectId?: string;
};

export class ProjectCatalog {
  private pending: Promise<void> = Promise.resolve();
  private fixed: Set<string>;
  constructor(
    private root: string,
    private projects: Project[],
    private file: string,
    private scope = root,
    private shared?: SharedMounts,
  ) {
    this.fixed = new Set(projects.map((p) => p.id));
  }
  private async exclusive<T>(work: () => Promise<T>) {
    const previous = this.pending;
    let release!: () => void;
    this.pending = new Promise<void>((r) => {
      release = r;
    });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }
  private async save(next: Project[]) {
    await writeFile(
      this.file + ".tmp",
      JSON.stringify({
        scope: this.scope,
        projects: next.filter((p) => !this.fixed.has(p.id)),
      }),
      { mode: 0o600 },
    );
    await rename(this.file + ".tmp", this.file);
  }
  private isSharedPath(folder: string) {
    return Boolean(
      this.shared &&
      path.dirname(folder) === path.resolve(this.shared.mountRoot),
    );
  }
  /** Shared folders listed in the bridge registry, with their mount state here. */
  async sharedFolders(): Promise<SharedFolder[]> {
    if (!this.shared) return [];
    let raw: any;
    try {
      raw = JSON.parse(await readFile(this.shared.registry, "utf8"));
    } catch {
      return [];
    }
    const mountRoot = path.resolve(this.shared.mountRoot);
    const folders: SharedFolder[] = [];
    for (const f of Array.isArray(raw?.folders) ? raw.folders : []) {
      if (
        typeof f?.id !== "string" ||
        !/^[a-z0-9-]{1,40}-[0-9a-f]{10}$/.test(f.id) ||
        f.containerPath !== path.join(mountRoot, f.id) ||
        typeof f.hostPath !== "string" ||
        !path.isAbsolute(f.hostPath) ||
        typeof f.name !== "string"
      )
        continue;
      let mounted = false;
      try {
        mounted =
          (await realpath(f.containerPath)) === f.containerPath &&
          (await stat(f.containerPath)).isDirectory();
      } catch {}
      const project = this.projects.find((p) => p.path === f.containerPath);
      folders.push({
        id: f.id,
        name: f.name.slice(0, 200),
        hostPath: f.hostPath,
        containerPath: f.containerPath,
        mounted,
        ...(project ? { projectId: project.id } : {}),
      });
    }
    return folders;
  }
  private async sharedDirectory(containerPath: string) {
    const folder = (await this.sharedFolders()).find(
      (f) => f.containerPath === containerPath,
    );
    if (!folder)
      throw Object.assign(
        Error("That folder isn't shared. Add it under Folders on this Mac."),
        { status: 403 },
      );
    if (!folder.mounted)
      throw Object.assign(
        Error(
          "That folder isn't mounted yet. Wait for the containers to restart, then try again.",
        ),
        { status: 409 },
      );
    return folder;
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
    let sameScope: boolean;
    try {
      const catalog = JSON.parse(await readFile(this.file, "utf8"));
      sameScope = catalog.scope === this.scope;
      saved = catalog.projects;
    } catch (e: any) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    for (const p of saved) {
      if (this.isSharedPath(p.path)) {
        // Shared folders don't depend on PROJECTS_ROOT; keep them while mounted.
        try {
          await this.sharedDirectory(p.path);
        } catch {
          continue;
        }
        if (!this.projects.some((v) => v.id === p.id)) this.projects.push(p);
        continue;
      }
      if (!sameScope) continue;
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
    return this.exclusive(async () => {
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
      await this.save([...this.projects, project]);
      this.projects.push(project);
      return project;
    });
  }
  /** Registers a folder shared through the host bridge, by its container path. */
  async registerShared(containerPath: string) {
    return this.exclusive(async () => {
      const folder = await this.sharedDirectory(containerPath);
      const old = this.projects.find((p) => p.path === folder.containerPath);
      if (old) return old;
      const project = {
        id:
          "project_" +
          createHash("sha256")
            .update("host-folder\n" + folder.hostPath)
            .digest("hex")
            .slice(0, 16),
        name: folder.name,
        path: folder.containerPath,
      };
      await this.save([...this.projects, project]);
      this.projects.push(project);
      return project;
    });
  }
  async archive(id: string) {
    if (this.fixed.has(id))
      throw Object.assign(
        Error("A configured base workspace cannot be archived"),
        { status: 403 },
      );
    return this.exclusive(async () => {
      const index = this.projects.findIndex((p) => p.id === id);
      if (index < 0)
        throw Object.assign(Error("Unknown project"), { status: 404 });
      await this.save(this.projects.filter((p) => p.id !== id));
      this.projects.splice(index, 1);
      return { archived: true };
    });
  }
}
