// Folders on this Mac: path checks, the shared-folder registry and the
// generated Compose override. Used by the native host bridge; the pure
// functions here never call Docker.
import { createHash } from "node:crypto";
import {
  lstat,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

export const HOST_MOUNT_ROOT = "/host-projects";
export const REGISTRY_FILE = "shared-folders.json";
export const OVERRIDE_MARKER = "# zarduk-host-folders";

const posix = path.posix;
// System locations that are refused together with everything inside them.
const SYSTEM_ROOTS = [
  "/System",
  "/Library",
  "/Applications",
  "/usr",
  "/bin",
  "/sbin",
  "/etc",
  "/dev",
  "/cores",
  "/opt",
  "/proc",
  "/sys",
  "/boot",
  "/root",
  "/run",
  "/snap",
  "/nix",
];
// /private and /var hold system state; only their temporary folders are allowed.
const ALLOWED_IN_SYSTEM = [
  "/private/tmp",
  "/private/var/folders",
  "/private/var/tmp",
  "/var/folders",
  "/var/tmp",
];
const RESTRICTED_PARENTS = ["/private", "/var"];
// Inside the home folder: refused with everything inside them.
const HOME_DENIED = ["Library", "Applications"];

const inside = (child, parent) =>
  child === parent || child.startsWith(parent === "/" ? "/" : parent + "/");

/**
 * Returns why a resolved (realpath) folder may not be shared, or null.
 * Pure: works on strings only, so it is testable on any platform.
 */
export function shareRefusal(folder, { home, protectedPaths = [] }) {
  if (typeof folder !== "string" || !posix.isAbsolute(folder))
    return "Choose an absolute folder path.";
  if (/[\0-\x1f\x7f]/.test(folder))
    return "Folder names with control characters are not supported.";
  const p = posix.normalize(folder).replace(/(.)\/$/, "$1");
  if (p !== folder.replace(/(.)\/$/, "$1"))
    return "Use a plain path without . or .. segments.";
  if (p === "/")
    return "The whole disk can't be shared. Choose a project folder.";
  const h = posix.normalize(home).replace(/(.)\/$/, "$1");
  if (inside(h, p))
    return p === h
      ? "Your home folder can't be shared: it holds keys, mail and app data. Choose a project folder inside it."
      : "This folder contains your home folder. Choose a project folder instead.";
  if (p.split("/").some((part) => part.startsWith(".")))
    return "Hidden folders (names starting with a dot, such as .ssh or .config) can't be shared.";
  for (const root of SYSTEM_ROOTS)
    if (inside(p, root)) return `System folders (${root}) can't be shared.`;
  for (const root of RESTRICTED_PARENTS)
    if (inside(p, root) && !ALLOWED_IN_SYSTEM.some((a) => inside(p, a)))
      return `System folders (${root}) can't be shared.`;
  if (["/Users", "/home", "/Volumes", "/mnt", "/media"].includes(p))
    return "Choose a project folder, not a top-level disk or user directory.";
  for (const name of HOME_DENIED)
    if (inside(p, posix.join(h, name)))
      return `~/${name} holds app data and credentials and can't be shared.`;
  for (const guarded of protectedPaths) {
    const g = posix.normalize(guarded).replace(/(.)\/$/, "$1");
    if (inside(g, p) || inside(p, g))
      return "This folder contains Zarduk's own configuration and bridge token. Choose a different folder.";
  }
  return null;
}

/**
 * Resolves user input to a real directory that may be shared. The mount uses
 * the resolved path, so a symlink can't redirect it after validation; a
 * symlink as the chosen folder itself is refused outright.
 */
export async function resolveShareable(input, options) {
  const fail = (message, status = 403) => {
    throw Object.assign(new Error(message), { status });
  };
  if (typeof input !== "string" || !input.trim() || input.length > 4096)
    fail("Choose a folder.", 400);
  let requested = input.trim();
  if (requested === "~" || requested.startsWith("~/"))
    requested = posix.join(options.home, requested.slice(1));
  if (!posix.isAbsolute(requested))
    fail("Choose an absolute folder path.", 400);
  requested = posix.normalize(requested).replace(/(.)\/$/, "$1");
  let info;
  try {
    info = await lstat(requested);
  } catch {
    fail("That folder doesn't exist.", 404);
  }
  if (info.isSymbolicLink())
    fail(
      "That is a link to another folder. Choose the folder it points to directly.",
    );
  if (!info.isDirectory()) fail("Only folders can be shared, not files.");
  const real = await realpath(requested);
  const refusal = shareRefusal(real, options);
  if (refusal) fail(refusal);
  // Re-check the resolved target is still a directory (no swap after lstat).
  if (!(await stat(real)).isDirectory()) fail("Only folders can be shared.");
  return real;
}

/** Lists the child folders of a host folder (directories only, no dotfiles). */
export async function browseHostFolder(input, options) {
  let requested =
    typeof input === "string" && input.trim() ? input.trim() : options.home;
  if (requested === "~" || requested.startsWith("~/"))
    requested = posix.join(options.home, requested.slice(1));
  if (!posix.isAbsolute(requested))
    throw Object.assign(new Error("Enter an absolute folder path."), {
      status: 400,
    });
  let dir;
  try {
    dir = await realpath(posix.normalize(requested));
    if (!(await stat(dir)).isDirectory()) throw new Error();
  } catch {
    throw Object.assign(new Error("That folder doesn't exist."), {
      status: 404,
    });
  }
  if (dir.split("/").some((part) => part.startsWith(".")))
    throw Object.assign(new Error("Hidden folders can't be browsed."), {
      status: 403,
    });
  let entries = [];
  try {
    entries = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => ({ name: e.name, path: posix.join(dir, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if (!["EACCES", "EPERM"].includes(error.code)) throw error;
    return {
      path: dir,
      parent: dir === "/" ? null : posix.dirname(dir),
      home: options.home,
      folders: [],
      shareable: false,
      reason:
        "macOS didn't allow the bridge to read this folder. Grant your Terminal access under System Settings → Privacy & Security → Files and Folders.",
    };
  }
  const reason = shareRefusal(dir, options);
  return {
    path: dir,
    parent: dir === "/" ? null : posix.dirname(dir),
    home: options.home,
    folders: entries,
    shareable: !reason,
    ...(reason ? { reason } : {}),
  };
}

export function slugify(name) {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "folder"
  );
}

/** Stable container path for a host folder: /host-projects/<slug>-<hash>. */
export function containerPathFor(hostPath) {
  const hash = createHash("sha256").update(hostPath).digest("hex").slice(0, 10);
  return `${HOST_MOUNT_ROOT}/${slugify(posix.basename(hostPath))}-${hash}`;
}

const ID = /^[a-z0-9-]{1,40}-[0-9a-f]{10}$/;

/** Parses registry JSON, dropping malformed entries. */
export function parseRegistry(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { version: 1, folders: [] };
  }
  const folders = Array.isArray(value?.folders) ? value.folders : [];
  return {
    version: 1,
    folders: folders.filter(
      (f) =>
        f &&
        typeof f.id === "string" &&
        ID.test(f.id) &&
        typeof f.hostPath === "string" &&
        posix.isAbsolute(f.hostPath) &&
        f.containerPath === containerPathFor(f.hostPath) &&
        f.containerPath === `${HOST_MOUNT_ROOT}/${f.id}` &&
        typeof f.name === "string",
    ),
  };
}

export async function readRegistry(file) {
  try {
    return parseRegistry(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, folders: [] };
    throw error;
  }
}

export async function writeRegistry(file, registry) {
  await writeFile(file + ".tmp", JSON.stringify(registry, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(file + ".tmp", file);
}

/** Adds a validated host folder. Idempotent: returns the existing entry. */
export function addFolder(registry, hostPath, now = new Date()) {
  const existing = registry.folders.find((f) => f.hostPath === hostPath);
  if (existing) return { registry, folder: existing, added: false };
  const containerPath = containerPathFor(hostPath);
  const folder = {
    id: posix.basename(containerPath),
    name: posix.basename(hostPath),
    hostPath,
    containerPath,
    addedAt: now.toISOString(),
  };
  return {
    registry: { version: 1, folders: [...registry.folders, folder] },
    folder,
    added: true,
  };
}

export function removeFolder(registry, id) {
  const folder = registry.folders.find((f) => f.id === id);
  if (!folder)
    throw Object.assign(new Error("That folder isn't shared."), {
      status: 404,
    });
  return {
    registry: {
      version: 1,
      folders: registry.folders.filter((f) => f.id !== id),
    },
    folder,
  };
}

// Compose interpolates $ in values, so it is escaped as $$.
const yamlString = (value) => JSON.stringify(value).replace(/\$/g, "$$$$");

/** Renders compose.override.yaml for the registry, or null when it is empty. */
export function renderOverride(registry) {
  if (!registry.folders.length) return null;
  const mounts = (readOnly) =>
    registry.folders
      .map((f) =>
        [
          "      - type: bind",
          `        source: ${yamlString(f.hostPath)}`,
          `        target: ${yamlString(f.containerPath)}`,
          ...(readOnly ? ["        read_only: true"] : []),
          "        bind:",
          "          create_host_path: false",
        ].join("\n"),
      )
      .join("\n");
  return [
    `${OVERRIDE_MARKER}: generated by the Zarduk host bridge. Do not edit.`,
    "# Manage these folders in Studio: Open project folder → Folders on this Mac.",
    "# Studio reads them; the OpenCode worker can read and write them.",
    "services:",
    "  studio:",
    "    volumes:",
    mounts(true),
    "  worker:",
    "    volumes:",
    mounts(false),
    "",
  ].join("\n");
}

/**
 * Writes (or removes) the generated override. Refuses to replace an override
 * file the owner wrote by hand.
 */
export async function writeOverride(file, registry) {
  let current = null;
  try {
    current = await readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (current !== null && !current.startsWith(OVERRIDE_MARKER))
    throw Object.assign(
      new Error(
        `${path.basename(file)} already exists and wasn't created by Zarduk. Move your own settings to another file, then try again.`,
      ),
      { status: 409 },
    );
  const text = renderOverride(registry);
  if (text === null) {
    await rm(file, { force: true });
    return false;
  }
  await writeFile(file + ".tmp", text, { mode: 0o644 });
  await rename(file + ".tmp", file);
  return true;
}

/** Arguments for `docker compose … up` that apply the override. */
export function composeUpArgs({
  composeDir,
  project,
  overrideFile,
  defaultOverride,
  overrideExists,
}) {
  const args = ["compose"];
  if (project) args.push("-p", project);
  if (overrideFile !== defaultOverride) {
    // Compose only merges compose.override.yaml on its own when no -f is given.
    args.push("-f", path.join(composeDir, "compose.yaml"));
    if (overrideExists) args.push("-f", overrideFile);
  }
  args.push("up", "-d", "--wait", "studio", "worker");
  return args;
}
