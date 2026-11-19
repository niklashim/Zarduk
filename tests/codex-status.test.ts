import { expect, it } from "vitest";
import { codexStatus } from "../scripts/codex-status.mjs";
it("checks metadata only and recognizes a ChatGPT CLI session", async () => {
  const calls: string[][] = [];
  const status = await codexStatus(async (_file, args) => {
    calls.push(args);
    return {
      stdout: args[0] === "--version" ? "codex-cli 0.169.0" : "",
      stderr: args[0] === "login" ? "Logged in using ChatGPT" : "",
    };
  });
  expect(calls).toEqual([["--version"], ["login", "status"]]);
  expect(status.authentication.status).toBe("authenticated");
  expect(status.authentication.method).toBe("ChatGPT");
  expect(status.executionVerified).toBe(false);
  expect(status.mode).toBe("handoff_only");
});
it("never returns raw login output, credentials or credential hints", async () => {
  const status = await codexStatus(async (_file, args) => ({
    stdout:
      args[0] === "--version"
        ? "codex-cli 0.169.0"
        : "Logged in using an API key - sk-sensitive-value",
  }));
  expect(status.authentication.method).toBe("API key");
  expect(JSON.stringify(status)).not.toContain("sk-sensitive");
});
it("reports signed out, missing CLI and unrecognized results truthfully", async () => {
  const out = await codexStatus(async (_file, args) => {
    if (args[0] === "login") throw { stderr: "Not logged in", stdout: "" };
    return { stdout: "codex-cli 0.169.0" };
  });
  expect(out.authentication.status).toBe("not_authenticated");
  const missing = await codexStatus(async () => {
    throw Error("ENOENT");
  });
  expect(missing.authentication.status).toBe("unavailable");
  const unknown = await codexStatus(async () => ({
    stdout: "unexpected secret text",
  }));
  expect(unknown.authentication.status).toBe("unknown");
  expect(JSON.stringify(unknown)).not.toContain("unexpected secret");
});
