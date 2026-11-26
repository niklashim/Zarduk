import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import http from "node:http";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  HOST_MOUNT_ROOT,
  OVERRIDE_MARKER,
  addFolder,
  browseHostFolder,
  composeUpArgs,
  containerPathFor,
  parseRegistry,
  removeFolder,
  renderOverride,
  resolveShareable,
  shareRefusal,
  slugify,
  writeOverride,
  type Registry,
} from "../scripts/host-folders.mjs";
import { ProjectCatalog } from "../apps/server/src/project-catalog.js";

const home = "/Users/alex";
const options = { home, protectedPaths: ["/Users/alex/Code/Zarduk"] };
const temps: string[] = [];
async function temp() {
  const dir = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "zarduk-host-folders-")),
  );
  temps.push(dir);
  return dir;
}
afterEach(async () => {
  while (temps.length) await rm(temps.pop()!, { recursive: true, force: true });
});

describe("shareRefusal", () => {
  it.each([
    ["/", /whole disk/],
    ["/Users/alex", /home folder/],
    ["/Users", /contains your home folder/],
    ["/System/Library", /System folders/],
    ["/Library/Application Support", /System folders/],
    ["/usr/local/src", /System folders/],
    ["/etc", /System folders/],
    ["/private/etc", /System folders/],
    ["/private/var/run", /System folders/],
    ["/var/run", /System folders/],
    ["/Users/alex/Library/Mobile Documents", /~\/Library/],
    ["/Users/alex/.ssh", /Hidden folders/],
    ["/Users/alex/.config/gcloud", /Hidden folders/],
    ["/Users/alex/Code/app/.git", /Hidden folders/],
    ["/Users/alex/Code", /Zarduk's own configuration/],
    ["/Users/alex/Code/Zarduk/workspace", /Zarduk's own configuration/],
    ["/Volumes", /top-level/],
    ["relative/path", /absolute/],
    ["/Users/alex/Code/../.ssh", /plain path/],
    ["/Users/alex/Code/a\nb", /control characters/],
  ])("refuses %s", (folder, reason) => {
    expect(shareRefusal(folder, options)).toMatch(reason);
  });
  it.each([
    "/Users/alex/Code/my-app",
    "/Users/alex/Documents/Notes",
    "/Volumes/External/Projects",
    "/private/var/folders/xy/T/fixture",
    "/tmp/scratch",
  ])("allows %s", (folder) => {
    expect(shareRefusal(folder, options)).toBeNull();
  });
});

describe("resolveShareable", () => {
  it("returns the real directory and refuses files, links and missing paths", async () => {
    const dir = await temp();
    const fakeHome = path.join(dir, "home");
    const project = path.join(fakeHome, "Code", "app");
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, "README.md"), "hi");
    await symlink("/", path.join(fakeHome, "Code", "escape"));
    await symlink(project, path.join(fakeHome, "Code", "alias"));
    const opts = { home: fakeHome, protectedPaths: [] };
    expect(await resolveShareable(project + "/", opts)).toBe(project);
    expect(await resolveShareable("~/Code/app", opts)).toBe(project);
    await expect(
      resolveShareable(path.join(project, "README.md"), opts),
    ).rejects.toThrow(/Only folders/);
    await expect(
      resolveShareable(path.join(fakeHome, "Code", "escape"), opts),
    ).rejects.toThrow(/link/);
    await expect(
      resolveShareable(path.join(fakeHome, "Code", "alias"), opts),
    ).rejects.toThrow(/link/);
    // A parent symlink is resolved and the real target is validated.
    await expect(
      resolveShareable(path.join(fakeHome, "Code", "escape", "usr"), opts),
    ).rejects.toThrow(/System folders/);
    await expect(
      resolveShareable(path.join(fakeHome, "nope"), opts),
    ).rejects.toMatchObject({ status: 404 });
    await expect(resolveShareable("~", opts)).rejects.toThrow(/home folder/);
    await expect(resolveShareable(42, opts)).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe("browseHostFolder", () => {
  it("lists directories only, hides dotfiles and reports shareability", async () => {
    const dir = await temp();
    const fakeHome = path.join(dir, "home");
    await mkdir(path.join(fakeHome, "Code", "b-app"), { recursive: true });
    await mkdir(path.join(fakeHome, "Code", "a-app"));
    await mkdir(path.join(fakeHome, ".ssh"));
    await writeFile(path.join(fakeHome, "notes.txt"), "x");
    await symlink("/", path.join(fakeHome, "root-link"));
    const opts = { home: fakeHome, protectedPaths: [] };
    const start = await browseHostFolder(undefined, opts);
    expect(start.path).toBe(fakeHome);
    expect(start.folders.map((f) => f.name)).toEqual(["Code"]);
    expect(start.shareable).toBe(false);
    const code = await browseHostFolder("~/Code", opts);
    expect(code.folders.map((f) => f.name)).toEqual(["a-app", "b-app"]);
    expect(code.shareable).toBe(true);
    expect(code.parent).toBe(fakeHome);
    await expect(browseHostFolder("~/.ssh", opts)).rejects.toThrow(/Hidden/);
  });
});

describe("registry and override", () => {
  const now = new Date("2026-11-26T10:00:00Z");
  it("derives stable, distinct container paths", () => {
    const a = containerPathFor("/Users/alex/Code/My App");
    expect(a).toMatch(/^\/host-projects\/my-app-[0-9a-f]{10}$/);
    expect(containerPathFor("/Users/alex/Code/My App")).toBe(a);
    expect(containerPathFor("/Users/alex/Other/My App")).not.toBe(a);
    expect(slugify("Ünïcode Földer!!")).toBe("unicode-folder");
    expect(slugify("…")).toBe("folder");
  });
  it("adds idempotently, removes, and drops malformed entries", () => {
    const empty: Registry = { version: 1, folders: [] };
    const first = addFolder(empty, "/Users/alex/Code/app", now);
    expect(first.added).toBe(true);
    expect(first.folder).toMatchObject({
      name: "app",
      hostPath: "/Users/alex/Code/app",
      containerPath: `${HOST_MOUNT_ROOT}/${first.folder.id}`,
      addedAt: now.toISOString(),
    });
    const again = addFolder(first.registry, "/Users/alex/Code/app", now);
    expect(again.added).toBe(false);
    expect(again.registry.folders).toHaveLength(1);
    const parsed = parseRegistry(
      JSON.stringify({
        folders: [
          first.folder,
          { ...first.folder, containerPath: "/workspaces/main" },
          { ...first.folder, id: "../../etc" },
          null,
        ],
      }),
    );
    expect(parsed.folders).toEqual([first.folder]);
    expect(parseRegistry("not json").folders).toEqual([]);
    expect(
      removeFolder(first.registry, first.folder.id).registry.folders,
    ).toEqual([]);
    expect(() => removeFolder(first.registry, "missing")).toThrow(
      /isn't shared/,
    );
  });
  it("renders read-only Studio and read/write worker mounts, escaping $", () => {
    const { registry, folder } = addFolder(
      { version: 1, folders: [] },
      '/Users/alex/Code/$HOME "quoted"',
      now,
    );
    const yaml = renderOverride(registry)!;
    expect(yaml.startsWith(OVERRIDE_MARKER)).toBe(true);
    expect(yaml).toContain('source: "/Users/alex/Code/$$HOME \\"quoted\\""');
    expect(yaml).toContain(`target: "${folder.containerPath}"`);
    const [studio, worker] = yaml.split("  worker:");
    expect(studio).toContain("read_only: true");
    expect(worker).not.toContain("read_only");
    expect(yaml).toContain("create_host_path: false");
    expect(yaml).not.toMatch(/docker\.sock/);
    expect(renderOverride({ version: 1, folders: [] })).toBeNull();
  });
  it("writes, removes and never replaces a hand-written override", async () => {
    const dir = await temp();
    const file = path.join(dir, "compose.override.yaml");
    const { registry } = addFolder(
      { version: 1, folders: [] },
      "/Users/alex/Code/app",
      now,
    );
    expect(await writeOverride(file, registry)).toBe(true);
    expect(await readFile(file, "utf8")).toBe(renderOverride(registry));
    expect(await writeOverride(file, { version: 1, folders: [] })).toBe(false);
    await expect(readFile(file, "utf8")).rejects.toThrow();
    await writeFile(file, "services: {}\n");
    await expect(writeOverride(file, registry)).rejects.toMatchObject({
      status: 409,
    });
    expect(await readFile(file, "utf8")).toBe("services: {}\n");
  });
  it("builds compose arguments for the default and a custom override", () => {
    const base = {
      composeDir: "/repo",
      defaultOverride: "/repo/compose.override.yaml",
      overrideExists: true,
    };
    expect(
      composeUpArgs({ ...base, overrideFile: base.defaultOverride }),
    ).toEqual(["compose", "up", "-d", "--wait", "studio", "worker"]);
    expect(
      composeUpArgs({
        ...base,
        project: "zarduk-test",
        overrideFile: "/tmp/o.yaml",
      }),
    ).toEqual([
      "compose",
      "-p",
      "zarduk-test",
      "-f",
      "/repo/compose.yaml",
      "-f",
      "/tmp/o.yaml",
      "up",
      "-d",
      "--wait",
      "studio",
      "worker",
    ]);
    expect(
      composeUpArgs({
        ...base,
        overrideExists: false,
        overrideFile: "/tmp/o.yaml",
      }),
    ).not.toContain("/tmp/o.yaml");
  });
});

describe("ProjectCatalog shared folders", () => {
  it("registers only mounted registry folders and keeps PROJECTS_ROOT working", async () => {
    const dir = await temp();
    const projectsRoot = path.join(dir, "projects");
    const mountRoot = path.join(dir, "host-projects");
    await mkdir(path.join(projectsRoot, "lib-app"), { recursive: true });
    const { registry, folder } = addFolder(
      { version: 1, folders: [] },
      "/Users/alex/Code/app",
    );
    // Rebase the container path onto the test mount root.
    const mounted = {
      ...folder,
      containerPath: path.join(mountRoot, folder.id),
    };
    const other = addFolder(registry, "/Users/alex/Code/pending").folder;
    const registryFile = path.join(dir, "shared-folders.json");
    await writeFile(
      registryFile,
      JSON.stringify({
        version: 1,
        folders: [
          mounted,
          { ...other, containerPath: path.join(mountRoot, other.id) },
          { ...folder, id: "evil-0123456789", containerPath: "/etc" },
        ],
      }),
    );
    await mkdir(mounted.containerPath, { recursive: true });
    const file = path.join(dir, "projects.json");
    const make = () =>
      new ProjectCatalog(
        projectsRoot,
        [{ id: "workspace", name: "Workspace", path: "/workspaces/main" }],
        file,
        "..",
        { registry: registryFile, mountRoot },
      );
    const catalog = make();
    const list = await catalog.sharedFolders();
    expect(list.map((f) => [f.name, f.mounted])).toEqual([
      ["app", true],
      ["pending", false],
    ]);
    const project = await catalog.registerShared(mounted.containerPath);
    expect(project).toMatchObject({ name: "app", path: mounted.containerPath });
    expect(await catalog.registerShared(mounted.containerPath)).toEqual(
      project,
    );
    expect((await catalog.sharedFolders())[0].projectId).toBe(project.id);
    await expect(
      catalog.registerShared(path.join(mountRoot, other.id)),
    ).rejects.toMatchObject({ status: 409 });
    await expect(catalog.registerShared("/etc")).rejects.toMatchObject({
      status: 403,
    });
    const lib = await catalog.register("lib-app");
    expect(lib.path).toBe(path.join(projectsRoot, "lib-app"));
    // Reload: both survive; a shared project whose mount disappeared is dropped.
    const reloaded = make();
    await reloaded.load();
    expect((await reloaded.browse("")).projects.map((p) => p.name)).toEqual([
      "Workspace",
      "app",
      "lib-app",
    ]);
    await rm(mounted.containerPath, { recursive: true });
    const unmounted = make();
    await unmounted.load();
    expect((await unmounted.browse("")).projects.map((p) => p.name)).toEqual([
      "Workspace",
      "lib-app",
    ]);
  });
});

describe("host bridge folder endpoints", () => {
  it("requires the token, browses, shares and unshares without Docker", async () => {
    const dir = await temp();
    const fakeHome = path.join(dir, "home");
    const project = path.join(fakeHome, "Code", "app");
    await mkdir(project, { recursive: true });
    await mkdir(path.join(dir, "compose"));
    const override = path.join(dir, "compose", "compose.override.yaml");
    const listener = http.createServer();
    await new Promise<void>((r) => listener.listen(0, "127.0.0.1", r));
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((r) => listener.close(() => r()));
    const child = spawn(
      process.execPath,
      [path.resolve("scripts/host-bridge.mjs")],
      {
        cwd: dir,
        env: {
          ...process.env,
          BRIDGE_PORT: String(port),
          BRIDGE_HOME: fakeHome,
          BRIDGE_COMPOSE: "off",
          BRIDGE_COMPOSE_OVERRIDE: override,
        },
        stdio: "ignore",
      },
    );
    const closed = new Promise<void>((r) => child.on("close", () => r()));
    try {
      const url = `http://127.0.0.1:${port}`;
      const deadline = Date.now() + 5000;
      while (true) {
        try {
          await fetch(url + "/folders");
          break;
        } catch {
          if (Date.now() > deadline) throw Error("Bridge startup timeout");
          await new Promise((r) => setTimeout(r, 20));
        }
      }
      expect((await fetch(url + "/folders")).status).toBe(401);
      const token = await readFile(
        path.join(dir, "data/host-bridge/token"),
        "utf8",
      );
      const call = async (p: string, body?: unknown) => {
        const r = await fetch(url + p, {
          method: body ? "POST" : "GET",
          headers: { Authorization: `Bearer ${token}` },
          body: body ? JSON.stringify(body) : undefined,
        });
        return { status: r.status, body: await r.json() };
      };
      const status = await call("/folders");
      expect(status.body).toMatchObject({ available: true, folders: [] });
      const browse = await call("/folders/browse", { path: "~/Code" });
      expect(browse.body.folders.map((f: any) => f.name)).toEqual(["app"]);
      expect((await call("/folders/share", { path: fakeHome })).status).toBe(
        403,
      );
      const shared = await call("/folders/share", { path: project });
      expect(shared.status).toBe(200);
      expect(shared.body.folder.hostPath).toBe(project);
      expect(await readFile(override, "utf8")).toContain(
        JSON.stringify(project),
      );
      const registry = JSON.parse(
        await readFile(
          path.join(dir, "data/host-bridge/shared-folders.json"),
          "utf8",
        ),
      );
      expect(registry.folders).toHaveLength(1);
      // The restart job (skipped here) settles before the next change.
      const settleDeadline = Date.now() + 5000;
      while ((await call("/folders")).body.job.state === "running") {
        if (Date.now() > settleDeadline) throw Error("Job did not settle");
        await new Promise((r) => setTimeout(r, 50));
      }
      const removed = await call("/folders/unshare", {
        id: shared.body.folder.id,
      });
      expect(removed.status).toBe(200);
      await expect(readFile(override, "utf8")).rejects.toThrow();
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  });
});
