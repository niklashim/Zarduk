import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  claudeSettings,
  requestClaudeBrief,
} from "../apps/server/src/claude.js";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv("ANTHROPIC_MODEL", "claude-test");
  vi.stubEnv("ANTHROPIC_API_KEY", "fake-credential");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchMock.mockReset();
});

it("checks model access without generating text or exposing the key", async () => {
  expect(claudeSettings()).toEqual({
    claudeConfigured: true,
    claudeModel: "claude-test",
  });
  fetchMock.mockResolvedValue(Response.json({ id: "claude-test" }));
  await expect(requestClaudeBrief()).resolves.toEqual({ model: "claude-test" });
  expect(fetchMock.mock.calls[0]).toEqual([
    "https://api.anthropic.com/v1/models/claude-test",
    expect.objectContaining({ method: "GET", body: undefined }),
  ]);
});
it("sends only the chosen task idea and returns a complete brief", async () => {
  fetchMock.mockResolvedValue(
    Response.json({
      content: [{ type: "text", text: "Move the button." }],
      stop_reason: "end_turn",
    }),
  );
  await expect(requestClaudeBrief("Move this")).resolves.toMatchObject({
    brief: "Move the button.",
  });
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).messages).toEqual(
    [{ role: "user", content: "Move this" }],
  );
});
it("rejects incomplete configuration and sanitizes provider errors", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  await expect(requestClaudeBrief("draft")).rejects.toThrow(
    "Set ANTHROPIC_API_KEY",
  );
  expect(fetchMock).not.toHaveBeenCalled();
  vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
  fetchMock.mockResolvedValue(
    new Response("sensitive upstream detail", { status: 401 }),
  );
  await expect(requestClaudeBrief()).rejects.toThrow(
    "Anthropic API key rejected (HTTP 401).",
  );
});
