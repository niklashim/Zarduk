import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  claudeSettings,
  requestClaudeBrief,
} from "../apps/server/src/claude.js";
import {
  claudeLoginState,
  startClaudeLogin,
  submitClaudeLoginCode,
} from "../apps/server/src/claude-login.js";

const fetchMock = vi.fn<typeof fetch>();
const emptyConfig = () => mkdtempSync(path.join(os.tmpdir(), "zarduk-claude-"));
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_MODEL", "claude-test");
  vi.stubEnv("ANTHROPIC_API_KEY", "fake-credential");
  vi.stubEnv("ANTHROPIC_CONFIG_DIR", emptyConfig());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchMock.mockReset();
});
const sentBody = (i = 0) =>
  JSON.parse(String(fetchMock.mock.calls[i][1]?.body));
const sentUrl = (i = 0) => String(fetchMock.mock.calls[i][0]);

it("checks model access without generating text or exposing the key", async () => {
  expect(claudeSettings()).toEqual({
    claudeConfigured: true,
    claudeModel: "claude-test",
    claudeAuth: "api_key",
  });
  fetchMock.mockResolvedValue(
    Response.json({ id: "claude-test", type: "model" }),
  );
  const result = await requestClaudeBrief();
  expect(result).toEqual({ model: "claude-test", auth: "api_key" });
  expect(JSON.stringify(result)).not.toContain("fake-credential");
  expect(sentUrl()).toBe("https://api.anthropic.com/v1/models/claude-test");
  expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
});

it("sends only the chosen task idea and returns a complete brief", async () => {
  fetchMock.mockResolvedValue(
    Response.json({
      model: "claude-test",
      content: [{ type: "text", text: "Move the button." }],
      stop_reason: "end_turn",
    }),
  );
  await expect(requestClaudeBrief("Move this")).resolves.toMatchObject({
    brief: "Move the button.",
  });
  expect(sentBody().messages).toEqual([{ role: "user", content: "Move this" }]);
  // Unknown/older model IDs get neither effort nor fallbacks (both can 400).
  expect(sentBody()).not.toHaveProperty("fallbacks");
  expect(sentBody()).not.toHaveProperty("output_config");
});

it("defaults to Claude Haiku 5.5 with low effort", async () => {
  vi.stubEnv("ANTHROPIC_MODEL", "");
  expect(claudeSettings().claudeModel).toBe("claude-haiku-5-5");
  fetchMock.mockResolvedValue(
    Response.json({
      model: "claude-haiku-5-5",
      content: [{ type: "text", text: "Brief" }],
      stop_reason: "end_turn",
    }),
  );
  await requestClaudeBrief("Draft");
  expect(sentBody()).toMatchObject({
    model: "claude-haiku-5-5",
    output_config: { effort: "low" },
  });
  // Refusal fallbacks exist only on the larger models.
  expect(sentBody()).not.toHaveProperty("fallbacks");
});

it("adds refusal fallbacks when a model that supports them is chosen", async () => {
  vi.stubEnv("ANTHROPIC_MODEL", "claude-opus-5-5");
  fetchMock.mockResolvedValue(
    Response.json({
      model: "claude-opus-5-5",
      content: [{ type: "text", text: "Brief" }],
      stop_reason: "end_turn",
    }),
  );
  await requestClaudeBrief("Draft");
  expect(sentBody()).toMatchObject({
    model: "claude-opus-5-5",
    fallbacks: "default",
    output_config: { effort: "low" },
  });
  const headers = new Headers(
    fetchMock.mock.calls[0][1]?.headers as HeadersInit,
  );
  expect(headers.get("anthropic-beta")).toContain(
    "server-side-fallback-2026-07-01",
  );
});

it("reports refusals and incomplete briefs", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ content: [], stop_reason: "refusal" }),
  );
  await expect(requestClaudeBrief("x")).rejects.toThrow("declined");
  fetchMock.mockResolvedValueOnce(
    Response.json({
      content: [{ type: "text", text: "Half" }],
      stop_reason: "max_tokens",
    }),
  );
  await expect(requestClaudeBrief("x")).rejects.toThrow("complete brief");
});

it("rejects missing credentials and sanitizes provider errors", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  expect(claudeSettings().claudeAuth).toBe("none");
  await expect(requestClaudeBrief("draft")).rejects.toThrow(
    "Sign in with a Claude Console account",
  );
  expect(fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
  fetchMock.mockResolvedValue(
    Response.json(
      {
        type: "error",
        error: {
          type: "authentication_error",
          message: "sensitive upstream detail",
        },
      },
      { status: 401 },
    ),
  );
  const error = (await requestClaudeBrief().catch((e) => e)) as Error;
  expect(error.message).toBe(
    "Anthropic rejected the credentials (HTTP 401). Check ANTHROPIC_API_KEY.",
  );
});

it("recognises a Console sign-in without reading the credentials", () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const dir = emptyConfig();
  mkdirSync(path.join(dir, "credentials"));
  writeFileSync(path.join(dir, "credentials", "default.json"), "{}");
  vi.stubEnv("ANTHROPIC_CONFIG_DIR", dir);
  expect(claudeSettings()).toMatchObject({
    claudeConfigured: true,
    claudeAuth: "console",
  });
});

function fakeAnt(exitCode = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    kill: vi.fn(),
  });
  const args: string[][] = [];
  const typed: string[] = [];
  child.stdin.on("data", (chunk) => {
    typed.push(String(chunk));
    setImmediate(() => child.emit("exit", exitCode));
  });
  const launch = ((_cmd: string, a: string[]) => {
    args.push(a);
    setImmediate(() =>
      child.stdout.write(
        "Open this URL to sign in:\nhttps://platform.claude.com/oauth/authorize?client_id=x&state=y\nPaste the code: ",
      ),
    );
    return child;
  }) as never;
  return { launch, args, typed, child };
}

it("relays the CLI's sign-in link and the pasted code", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const ant = fakeAnt();
  await expect(startClaudeLogin(ant.launch)).resolves.toEqual({
    url: "https://platform.claude.com/oauth/authorize?client_id=x&state=y",
  });
  expect(ant.args[0]).toEqual([
    "auth",
    "login",
    "--no-browser",
    "--timeout",
    "10m",
  ]);
  expect(claudeLoginState()).toMatchObject({ pending: true });
  await expect(submitClaudeLoginCode(" abc-123 ")).resolves.toEqual({
    signedIn: true,
  });
  expect(ant.typed).toEqual(["abc-123\n"]);
  expect(claudeLoginState()).toEqual({ pending: false });
});

it("reports a rejected code and refuses to start while an API key is set", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const ant = fakeAnt(1);
  await startClaudeLogin(ant.launch);
  await expect(submitClaudeLoginCode("wrong-code")).rejects.toThrow(
    "not completed",
  );
  vi.stubEnv("ANTHROPIC_API_KEY", "key");
  await expect(startClaudeLogin(fakeAnt().launch)).rejects.toThrow(
    "ANTHROPIC_API_KEY",
  );
});
