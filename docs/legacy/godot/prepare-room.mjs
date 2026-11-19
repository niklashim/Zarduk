import { cp, mkdir, access, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
const source = path.resolve(process.argv[2] || "../the_room");
const dest = path.resolve(".local-projects/the-rooms");
await mkdir("data/host-bridge", { recursive: true, mode: 0o700 });
await writeFile(
  "data/host-bridge/projects.json",
  JSON.stringify(
    [
      { id: "sandbox", path: path.resolve("sandbox") },
      { id: "the-rooms", path: dest },
    ],
    null,
    2,
  ) + "\n",
);
await access(path.join(source, "AGENTS.md"));
await access(path.join(source, "project.godot"));
try {
  await access(dest);
  console.log(`Existing isolated copy retained: ${dest}`);
  process.exit(0);
} catch {}
await mkdir(path.dirname(dest), { recursive: true });
const excluded = new Set([
  ".git",
  ".godot",
  "artifacts",
  "exports",
  "releases",
  "node_modules",
  ".venv",
  ".DS_Store",
]);
console.log(
  `Copying trusted game source into ${dest}. Original source remains untouched.`,
);
await cp(source, dest, {
  recursive: true,
  errorOnExist: true,
  force: false,
  dereference: false,
  filter: (src) =>
    !path
      .relative(source, src)
      .split(path.sep)
      .some((p) => excluded.has(p)),
});
await writeFile(
  path.join(dest, ".gitignore"),
  (await readFile(path.join(dest, ".gitignore"), "utf8").catch(() => "")) +
    "\n.godot/\nartifacts/\n",
);
console.log(
  "Isolated project ready. AGENTS.md and specialist files are preserved.",
);
