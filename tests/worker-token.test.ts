import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { initializeWorkerToken } from "../apps/server/src/worker-token.js";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "worker-auth-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it("creates one private worker credential and reuses it on restart", () => {
  const token = initializeWorkerToken(directory);
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  expect(initializeWorkerToken(directory) === token).toBe(true);
});
it("rejects a damaged credential without silently replacing it", () => {
  const file = path.join(directory, "token");
  writeFileSync(file, "");
  expect(() => initializeWorkerToken(directory)).toThrow("Invalid token");
  expect(readFileSync(file, "utf8")).toBe("");
});
