import { afterEach, expect, it, vi } from "vitest";
import express from "express";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../apps/server/src/store.js";
import {
  checkWebhook,
  describeEvent,
  notificationApi,
  webhookBody,
} from "../apps/server/src/notifications.js";
import type { Task } from "../packages/shared/src/types.js";

afterEach(() => vi.unstubAllGlobals());
const slackUrl =
  "https://hooks.slack.com/services/T000/B000/fixturefixturefixture";
const task = (value: Partial<Task>) =>
  ({
    title: "Fix checkout",
    reference: "TASK-shop-002",
    changes: [],
    ...value,
  }) as Task;

it("accepts only Slack and Microsoft webhook hosts over https", () => {
  expect(checkWebhook("slack", slackUrl)).toBe(slackUrl);
  expect(
    checkWebhook(
      "teams",
      "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=x",
    ),
  ).toContain("logic.azure.com");
  for (const [kind, url] of [
    ["slack", "http://hooks.slack.com/services/a"],
    ["slack", "https://hooks.slack.com.evil.example/services/a"],
    ["slack", "https://user:pw@hooks.slack.com/services/a"],
    ["slack", "https://127.0.0.1/services/a"],
    ["teams", "https://evil-logic.azure.com.example/x"],
    ["teams", slackUrl],
    ["slack", "not a url"],
  ] as const)
    expect(() => checkWebhook(kind, url)).toThrow();
});

it("writes a Slack message and a Teams card", () => {
  const message = { title: "Finished: A <b>", lines: ["Room · Dev", "Ran 5s"] };
  expect(webhookBody("slack", message, "U012AB3CD")).toEqual({
    text: "<@U012AB3CD> *Finished: A &lt;b&gt;*\nRoom · Dev\nRan 5s",
  });
  const card = webhookBody("teams", message) as any;
  expect(card.attachments[0].contentType).toBe(
    "application/vnd.microsoft.card.adaptive",
  );
  expect(card.attachments[0].content.body.map((b: any) => b.text)).toEqual([
    "Finished: A <b>",
    "Room · Dev",
    "Ran 5s",
  ]);
});

it("describes finished, failed and waiting work, and stays quiet otherwise", () => {
  const done = task({
    startedAt: "2026-01-01T10:00:00Z",
    finishedAt: "2026-01-01T10:04:14Z",
    changes: [{ path: "a", kind: "modified" }],
    assignment: { instanceName: "Developer" } as Task["assignment"],
  });
  expect(
    describeEvent({ kind: "task.completed", message: "" }, done, "Shop"),
  ).toEqual({
    topic: "done",
    title: "Finished: TASK-shop-002 · Fix checkout",
    lines: ["Shop · Developer", "Ran 4m 14s · 1 file changed"],
  });
  expect(
    describeEvent(
      { kind: "task.failed", message: "" },
      task({ error: "Tests failed" }),
    ),
  ).toMatchObject({ topic: "failed", lines: ["Tests failed"] });
  expect(
    describeEvent({ kind: "task.awaiting_approval", message: "" }, task({})),
  ).toMatchObject({ topic: "needsYou" });
  // A preparation step that never ran, and ordinary progress events.
  expect(
    describeEvent(
      { kind: "task.completed", message: "" },
      task({ startedAt: null }),
    ),
  ).toBeUndefined();
  expect(
    describeEvent({ kind: "task.running", message: "" }, done),
  ).toBeUndefined();
});

it("stores the address privately and posts only the chosen kinds of news", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zarduk-notify-"));
  const store = new Store(path.join(dir, "db.sqlite"));
  const app = express();
  app.use(express.json());
  const notifier = notificationApi(app, store);
  app.use((e: any, _q: any, r: any, _n: any) =>
    r.status(e.status || 400).json({ error: e.message }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.on("listening", r));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/notifications`;
  const realFetch = fetch;
  const call = (suffix: string, body?: unknown) =>
    realFetch(url + suffix, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  expect(
    (
      await call("", {
        kind: "slack",
        name: "x",
        url: "https://example.com/hook",
      })
    ).status,
  ).toBe(400);
  const created = await call("", {
    kind: "slack",
    name: "#dev",
    url: slackUrl,
    topics: { done: true, failed: false, needsYou: false },
  });
  expect(created.status).toBe(201);
  const listed = await (await call("")).text();
  expect(listed).toContain("hooks.slack.com");
  expect(listed).not.toContain("fixturefixture");
  const { id } = JSON.parse(listed)[0];

  const sent: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", async (target: string, init: RequestInit) => {
    sent.push({ url: target, body: JSON.parse(String(init.body)) });
    return new Response("ok");
  });
  const created2 = store.create(
    { projectId: "workspace", title: "Fix checkout", prompt: "p" } as any,
    "model",
  );
  store.transition(created2.id, "connecting");
  store.transition(created2.id, "running");
  notifier.onEvent(
    store.transition(created2.id, "failed") && {
      id: 1,
      taskId: created2.id,
      kind: "task.failed",
      message: "",
      createdAt: "",
    },
  );
  expect(sent).toHaveLength(0); // "failed" is switched off for this target
  store.db
    .prepare(
      "UPDATE tasks SET data=json_set(data,'$.state','running') WHERE id=?",
    )
    .run(created2.id);
  store.transition(created2.id, "completed");
  notifier.onEvent({
    id: 2,
    taskId: created2.id,
    kind: "task.completed",
    message: "",
    createdAt: "",
  });
  await new Promise((r) => setTimeout(r, 10));
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe(slackUrl);
  expect(sent[0].body.text).toContain("*Finished:");
  expect(sent[0].body.text).toContain("Fix checkout");

  await call(`/${id}/test`, {});
  expect(sent).toHaveLength(2);
  expect((await call(`/${id}/remove`, {})).status).toBe(200);
  expect(await (await call("")).json()).toEqual([]);
  server.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
