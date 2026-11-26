import { afterEach, expect, it, vi } from "vitest";
import { unloadOtherModels } from "../apps/server/src/scheduler.js";

afterEach(() => vi.unstubAllGlobals());

it("unloads only the models the waiting task doesn't use", async () => {
  const calls: { url: string; body?: string }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    return new Response(
      JSON.stringify(
        url.endsWith("/api/ps")
          ? { models: [{ name: "qwen3.5:4b" }, { name: "gemma4:e4b-16k" }] }
          : {},
      ),
    );
  });
  const unloaded = await unloadOtherModels({ model: "gemma4:e4b" } as never);
  expect(unloaded).toEqual(["qwen3.5:4b"]);
  const unload = calls.filter((c) => c.url.endsWith("/api/generate"));
  expect(unload.map((c) => JSON.parse(c.body!))).toEqual([
    { model: "qwen3.5:4b", keep_alive: 0 },
  ]);
});
