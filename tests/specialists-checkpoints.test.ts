import { afterEach, expect, it } from "vitest";
import {
  mkdtemp,
  realpath,
  writeFile,
  mkdir,
  readFile,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { discoverProjectAgents } from "../apps/server/src/agents.js";
import { checkpoint } from "../apps/server/src/checkpoints.js";
import { enforceRoute } from "../apps/server/src/router.js";
const exec = promisify(execFile);
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
async function temp() {
  const p = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "studio-specialists-")),
  );
  dirs.push(p);
  return p;
}
it("discovers table specialists and TOML instructions without executing arbitrary configuration", async () => {
  const root = await temp();
  await writeFile(
    path.join(root, "AGENTS.md"),
    "| `room_gameplay` | Gameplay interactions |\n| `room_qa` | Independent QA, no implementation edits |\n",
  );
  await mkdir(path.join(root, "agent_setup/agents"), { recursive: true });
  await writeFile(
    path.join(root, "agent_setup/agents/room_gameplay.toml"),
    'name = "room_gameplay"\ndeveloper_instructions = """Preserve inventory IDs. Do not spawn agents."""',
  );
  const agents = await discoverProjectAgents({
    id: "test",
    name: "Test",
    path: root,
  });
  expect(agents).toHaveLength(2);
  expect(agents[0]).toMatchObject({
    id: "room_gameplay",
    discovered: true,
    instructions: expect.stringContaining("inventory"),
  });
  expect(agents[1].readOnly).toBe(true);
});
it("uses execution location for routing even when complex files are local", () => {
  expect(
    enforceRoute("local", "Create one small script, not a multi-file system."),
  ).toMatchObject({ provider: "local", override: false });
  expect(
    enforceRoute(
      "local",
      "Fix a multi-file navigation system in /Users/local/game",
    ),
  ).toMatchObject({ provider: "cloud", override: true });
  expect(
    enforceRoute("local", "Write five dialogue descriptions"),
  ).toMatchObject({ provider: "local", override: false });
  // Web-app navigation and the word "procedural" are ordinary local work.
  for (const prompt of [
    "Fix the navigation bar on mobile",
    "Implement keyboard navigation for the menu",
    "Rewrite this procedural code as small functions",
  ])
    expect(enforceRoute("local", prompt)).toMatchObject({
      provider: "local",
      override: false,
    });
  for (const prompt of [
    "Implement navigation",
    "Build enemy pathfinding",
    "Create procedural terrain generation",
  ])
    expect(enforceRoute("local", prompt)).toMatchObject({ provider: "cloud" });
});
it("creates real Git checkpoint refs without changing HEAD, staging or dirty content", async () => {
  const root = await temp();
  const project = { id: "test", name: "Test", path: root };
  await writeFile(path.join(root, "game.gd"), "initial");
  await expect(checkpoint(project, false)).rejects.toThrow("consent");
  const first = await checkpoint(project, true);
  expect(first.ref).toMatch(/^refs\/studio\/checkpoints\//);
  const git = async (args: string[]) =>
    (await exec("git", args, { cwd: root })).stdout;
  expect(await git(["show", `${first.commit}:game.gd`])).toBe("initial");
  await git(["add", "game.gd"]);
  const stagedBefore = await git(["ls-files", "--stage"]);
  await writeFile(path.join(root, "game.gd"), "modified");
  const second = await checkpoint(project, true);
  expect(await git(["show", `${second.commit}:game.gd`])).toBe("modified");
  expect(await git(["ls-files", "--stage"])).toBe(stagedBefore);
  expect(await readFile(path.join(root, "game.gd"), "utf8")).toBe("modified");
  await expect(git(["rev-parse", "--verify", "HEAD"])).rejects.toThrow();
});

it("checkpoints a selected subfolder without capturing dirty sibling files", async () => {
  const root = await temp();
  const folder = path.join(root, "selected");
  const git = async (...args: string[]) =>
    (await exec("git", args, { cwd: root })).stdout.trim();
  await git("init");
  await mkdir(folder);
  await writeFile(path.join(folder, "removed.txt"), "original");
  await writeFile(path.join(root, "sibling.txt"), "original");
  await git("add", ".");
  await git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "Initial",
  );
  const head = await git("rev-parse", "HEAD");
  await writeFile(path.join(root, "sibling.txt"), "staged sibling edit");
  await git("add", "sibling.txt");
  const index = await git("ls-files", "--stage");
  await rm(path.join(folder, "removed.txt"));
  await writeFile(path.join(folder, "new.txt"), "selected change");
  const saved = await checkpoint(
    { id: "sub", name: "Selected", path: folder },
    true,
  );
  expect(await git("show", `${saved.ref}:selected/new.txt`)).toBe(
    "selected change",
  );
  expect(await git("ls-tree", "-r", "--name-only", saved.ref)).toBe(
    "selected/new.txt\nsibling.txt",
  );
  expect(await git("show", `${saved.ref}:sibling.txt`)).toBe("original");
  expect(await git("rev-parse", "HEAD")).toBe(head);
  expect(await git("ls-files", "--stage")).toBe(index);
});
