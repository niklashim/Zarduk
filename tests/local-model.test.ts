import { beforeEach, afterEach, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Store } from "../apps/server/src/store.js";
import { config } from "../apps/server/src/config.js";
import {
  selectLocalModel,
  restoreLocalModel,
} from "../apps/server/src/local-model.js";
let store: Store,
  server: Server,
  dir: string,
  old: typeof config,
  selected: string,
  specialistSent: string | undefined,
  fail: boolean;
beforeEach(async () => {
  old = { ...config };
  dir = await mkdtemp(path.join(os.tmpdir(), "zarduk-default-model-"));
  config.bridgeTokenFile = path.join(dir, "token");
  await writeFile(config.bridgeTokenFile, "fixture-only");
  selected = "native4b";
  fail = false;
  const app = express();
  app.use(express.json());
  app.get("/api/tags", (_q, r) =>
    r.json({ models: [{ name: "native4b" }, { name: "native16k" }] }),
  );
  app.post("/manager/settings", (q, r) => {
    expect(q.headers.authorization).toBe("Bearer fixture-only");
    if (fail) {
      r.status(503).json({ error: "fixture worker unavailable" });
      return;
    }
    selected = q.body.localModel;
    specialistSent = q.body.specialistModel;
    r.json({ localModel: selected });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  config.workerUrl =
    config.ollamaUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  config.executionBackend = "opencode-v2";
  config.ollamaModel = config.opencodeModel = "native4b";
  store = new Store(path.join(dir, "studio.sqlite"));
});
afterEach(async () => {
  store.close();
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  Object.assign(config, old);
  await rm(dir, { recursive: true, force: true });
});
it("changes both local defaults and worker without rewriting explicit preferences or existing task models", async () => {
  store.saveRecord("instance", { id: "owner", preferredModel: "native4b" });
  const task = store.create(
    {
      projectId: "workspace",
      title: "Existing task",
      prompt: "Fixture only",
      provider: "local",
    },
    "native4b",
    "awaiting_approval",
  );
  const before = store.task(task.id);
  await selectLocalModel(store, { model: "native16k" });
  expect(selected).toBe("native16k");
  expect(config.ollamaModel).toBe("native16k");
  expect(config.opencodeModel).toBe("native16k");
  expect(store.records<any>("instance")[0].preferredModel).toBe("native4b");
  expect(store.task(task.id)).toEqual(before);
  store.close();
  store = new Store(path.join(dir, "studio.sqlite"));
  config.ollamaModel = config.opencodeModel = "old-environment-default";
  restoreLocalModel(store);
  expect(config.ollamaModel).toBe("native16k");
  expect(store.task(task.id)).toEqual(before);
});
it("rejects uninstalled models and extra fields without downloading or changing defaults", async () => {
  await expect(selectLocalModel(store, { model: "missing" })).rejects.toThrow(
    /not installed/,
  );
  await expect(
    selectLocalModel(store, { model: "native16k", url: "https://example.com" }),
  ).rejects.toThrow();
  expect(selected).toBe("native4b");
  expect(config.ollamaModel).toBe("native4b");
  expect(store.setting("local:defaultModel", null)).toBeNull();
});
it("a worker failure preserves the previous local defaults and saved selection", async () => {
  fail = true;
  await expect(selectLocalModel(store, { model: "native16k" })).rejects.toThrow(
    /worker unavailable/,
  );
  expect(selected).toBe("native4b");
  expect(config.opencodeModel).toBe("native4b");
  expect(store.setting("local:defaultModel", null)).toBeNull();
});

it("sets the Project Manager and specialist models separately and keeps both", async () => {
  await selectLocalModel(store, { model: "native4b", role: "manager" });
  await selectLocalModel(store, { model: "native16k", role: "specialists" });
  expect(config.ollamaModel).toBe("native4b");
  expect(config.opencodeModel).toBe("native16k");
  // The worker learns both, so it can register the specialist model too.
  expect(selected).toBe("native4b");
  expect(specialistSent).toBe("native16k");
  store.close();
  store = new Store(path.join(dir, "studio.sqlite"));
  config.ollamaModel = config.opencodeModel = "old-environment-default";
  restoreLocalModel(store);
  expect(config.ollamaModel).toBe("native4b");
  expect(config.opencodeModel).toBe("native16k");
});
