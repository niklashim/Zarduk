import { createHash } from "node:crypto";
import {
  lstat,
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
