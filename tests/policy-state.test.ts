import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../apps/server/src/store.js";
import {
  canTransition,
  routeTask,
  taskInput,
} from "../packages/shared/src/types.js";
import { localEndpoint } from "../apps/server/src/config.js";

const input = {
  projectId: "sandbox",
  title: "Example",
  prompt: "Create a script",
  provider: "local" as const,
};
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});
describe("deterministic local routing", () => {
  it("permits local and rejects cloud even when an untrusted prompt asks for it", () => {
    expect(routeTask("local").allowed).toBe(true);
    expect(routeTask("cloud")).toEqual({
      allowed: false,
      reason: expect.stringContaining("disabled"),
    });
    expect(
      taskInput.safeParse({ ...input, approved: true, command: "rm -rf /" })
        .success,
    ).toBe(false);
  });
  it("rejects remote, credential-bearing and path-bearing endpoints", () => {
    for (const value of [
      "https://cloud.example",
      "http://192.168.1.10:11434",
      "http://user:pass@localhost",
      "http://localhost/evil",
      "http://localhost/?token=secret",
    ])
      expect(() => localEndpoint(value)).toThrow();
    expect(localEndpoint("http://host.docker.internal:11434")).toBe(
      "http://host.docker.internal:11434",
    );
  });
});
describe("persisted task state machine", () => {
  it("rejects illegal transitions and keeps terminal outcomes immutable", () => {
    const store = new Store(":memory:");
    cleanup.push(() => store.close());
    const task = store.create(input, "qwen3.5:4b");
    expect(() => store.transition(task.id, "completed")).toThrow(
      "Cannot transition",
    );
    store.transition(task.id, "running");
    store.transition(task.id, "validating");
    store.transition(task.id, "completed");
    expect(store.task(task.id)).toMatchObject({
      state: "completed",
      startedAt: expect.any(String),
      finishedAt: expect.any(String),
    });
    expect(() => store.transition(task.id, "running")).toThrow();
    expect(canTransition("queued", "cancelled")).toBe(true);
  });
  it("recovers interrupted tasks and chat across a real database reopen", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "studio-test-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "test.sqlite");
    let store = new Store(file);
    const task = store.create(input, "qwen3.5:4b");
    store.transition(task.id, "running");
    const complete = store.create(input, "qwen3.5:4b");
    store.transition(complete.id, "running");
    store.transition(complete.id, "completed");
    store.saveMessage({
      id: "message",
      projectId: "sandbox",
      role: "assistant",
      content: "partial",
      state: "streaming",
      createdAt: new Date().toISOString(),
    });
    const last = store.events().at(-1)!.id;
    store.close();
    store = new Store(file);
    cleanup.push(() => store.close());
    store.recover();
    expect(store.task(task.id).state).toBe("interrupted");
    expect(store.task(task.id).changeError).toContain("after restart");
    expect(store.task(complete.id).state).toBe("completed");
    expect(store.messages()[0]).toMatchObject({
      content: "partial",
      state: "interrupted",
    });
    expect(store.events(last)[0]).toMatchObject({ kind: "task.interrupted" });
  });
});
