import { randomBytes } from "node:crypto";
import { mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const workspace = path.resolve(process.env.WORKSPACE_PATH || "workspace");
await mkdir(workspace, { recursive: true });
async function create(name, text) {
  try {
    await writeFile(path.join(workspace, name), text, { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
}
await create(
  "README.md",
  "# Workspace\n\nThis is Zarduk’s authorized working folder for local coding, analysis and document tasks. Add your project files here. Agent profiles are instructions; tools and permissions are configured separately in Zarduk.\n",
);
await create(
  "AGENTS.md",
  [
    "# Workspace guidance",
    "",
    "Every agent reads this file before its own role profile. Keep it short and put the most important rules first.",
    "",
    "## Commands",
    "- (Add the commands that test, lint and build your project, for example `npm test`.)",
    "",
    "Run the checks that cover your change before you finish, and report the result. If a command is unavailable to you, say so.",
    "",
    "## Conventions",
    "- Read the surrounding code first and match its naming, formatting and patterns.",
    "- Keep changes small and inside the task. Preserve existing user changes.",
    "- Report what you actually ran and what you could not verify.",
    "",
    "## Don't",
    "- Don't read or print `.env` files, keys or credentials.",
    "- Don't commit, push, deploy or delete files unless the task says so.",
    "",
  ].join("\n"),
);
await create(
  ".gitignore",
  ".env\n.env.*\nnode_modules/\n.venv/\n__pycache__/\n.DS_Store\n",
);
try {
  await access(path.join(workspace, ".git"));
} catch {
  await promisify(execFile)(
    "git",
    ["-c", "core.hooksPath=/dev/null", "init", "-q", workspace],
    { timeout: 5000 },
  );
}
await mkdir("data/host-bridge", { recursive: true, mode: 0o700 });
try {
  await writeFile("data/host-bridge/token", randomBytes(32).toString("hex"), {
    mode: 0o600,
    flag: "wx",
  });
} catch (e) {
  if (e.code !== "EEXIST") throw e;
}
await writeFile(
  "data/host-bridge/projects.json",
  JSON.stringify([{ id: "workspace", path: workspace }], null, 2) + "\n",
  { mode: 0o600 },
);
console.log(
  `Workspace prepared at ${workspace}. Existing files preserved; no commits created.`,
);
