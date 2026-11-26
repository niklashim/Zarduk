import { expect, it, vi } from "vitest";
import { InferenceGate } from "../apps/server/src/inference.js";

it("lets local work run alongside a cloud run, but never two of a kind", () => {
  const gate = new InferenceGate();
  const onFree = vi.fn();
  gate.onFree = onFree;
  const idle = vi.fn();
  gate.onIdle(idle);
  const cloud = gate.acquire("Approved Codex task", {
    allowsChat: true,
    cloud: true,
  });
  expect(gate.busy).toBe(true);
  expect(gate.localBusy).toBe(false);
  // A second hosted run, or any run while a local one is active, still waits.
  expect(() => gate.acquire("Another cloud run", { cloud: true })).toThrow(
    /busy/,
  );
  const local = gate.acquire("Local planning");
  expect(gate.localBusy).toBe(true);
  expect(() => gate.acquire("More local work")).toThrow(/busy/);
  local();
  // Local model free: chat/local listeners wake, the task queue does not yet.
  expect(idle).toHaveBeenCalledTimes(1);
  expect(onFree).not.toHaveBeenCalled();
  expect(gate.activity).toBe("Approved Codex task");
  cloud();
  expect(onFree).toHaveBeenCalledTimes(1);
  expect(gate.busy).toBe(false);
});
