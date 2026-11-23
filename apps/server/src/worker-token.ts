import { randomBytes, randomUUID } from "node:crypto";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

// The Docker volume directory is setgid so new files inherit Studio's group.
// Publish only a complete token, including if two workers initialize concurrently.
export function initializeWorkerToken(directory: string) {
  const file = path.join(directory, "token");
  let token: string;
  try {
    token = readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const temp = path.join(directory, "." + randomUUID());
    writeFileSync(temp, randomBytes(32).toString("hex"), {
      mode: 0o440,
      flag: "wx",
    });
    try {
      linkSync(temp, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    } finally {
      unlinkSync(temp);
    }
    token = readFileSync(file, "utf8").trim();
  }
  if (!/^[a-f0-9]{64}$/.test(token))
    throw new Error("Invalid token in the worker authentication volume.");
  return token;
}
