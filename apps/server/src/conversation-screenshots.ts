import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import type { Project } from "../../../packages/shared/src/types.js";
import { projectPath } from "./files.js";

export function screenshotFolder(taskId: string) {
  return `artifacts/room-chat/${taskId}`;
}

const imageName = /^[a-z0-9][a-z0-9_. -]{0,100}\.(png|jpe?g|webp)$/i;

async function directory(project: Project, taskId: string) {
  if (!/^[a-f0-9-]{36}$/.test(taskId)) return;
  const folder = path.join(
    await projectPath(project),
    screenshotFolder(taskId),
  );
  if ((await realpath(folder)) === folder) return folder;
}

export async function screenshotNames(project: Project, taskId: string) {
  try {
    const folder = await directory(project, taskId);
    if (!folder) return [];
    return (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && imageName.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .slice(0, 3);
  } catch {
    return [];
  }
}

export async function readScreenshot(
  project: Project,
  taskId: string,
  name: string,
) {
  if (!imageName.test(name)) return;
  try {
    const folder = await directory(project, taskId);
    if (!folder) return;
    const filename = path.join(folder, name);
    const file = await open(
      filename,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size < 12 ||
        stat.size > 4 * 1024 * 1024 ||
        (await realpath(filename)) !== filename
      )
        return;
      const bytes = Buffer.alloc(stat.size);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== bytes.length) return;
      const ext = path.extname(name).toLowerCase();
      if (
        ext === ".png" &&
        bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      )
        return { bytes, type: "image/png" };
      if (
        (ext === ".jpg" || ext === ".jpeg") &&
        bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      )
        return { bytes, type: "image/jpeg" };
      if (
        ext === ".webp" &&
        bytes.toString("ascii", 0, 4) === "RIFF" &&
        bytes.toString("ascii", 8, 12) === "WEBP"
      )
        return { bytes, type: "image/webp" };
    } finally {
      await file.close();
    }
  } catch {
    return;
  }
}
