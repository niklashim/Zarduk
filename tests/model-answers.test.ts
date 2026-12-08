import { expect, it } from "vitest";
import {
  parseModelJson,
  tidyChatDecision,
  tidyEpicDecision,
  tidyPlan,
} from "../apps/server/src/model-answers.js";

it("finds the JSON in a reply with a code fence or text around it", () => {
  expect(parseModelJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
  expect(
    parseModelJson('Sure! Here it is:\n{"a": {"b": 2}}\nHope it helps.'),
  ).toEqual({
    a: { b: 2 },
  });
  expect(() => parseModelJson("no json here")).toThrow();
});

it("repairs the near-misses of an epic decision without changing its meaning", () => {
  expect(
    tidyEpicDecision({
      action: "ASSIGN",
      reason: "Start with the model.",
      outline: [{ stage: 0, title: "Build" }, "Verify", "", 7],
      extra: "ignored",
      task: {
        name: "T".repeat(200),
        description: "Do the thing.",
        agent: "Developer",
        stage: "1",
        provider: "LOCAL",
        notes: "ignored",
      },
    }),
  ).toEqual({
    action: "assign",
    summary: "Start with the model.",
    outline: ["Build", "Verify", "7"],
    task: {
      title: "T".repeat(140),
      prompt: "Do the thing.",
      agentId: "Developer",
      stage: 1,
      provider: "local",
    },
  });
  // No action word but a task to hand out; a missing title comes from the brief.
  expect(
    tidyEpicDecision({
      task: { prompt: "Fix the cart\nDetails…", agentId: "a" },
    }),
  ).toMatchObject({
    action: "assign",
    summary: "Next: Fix the cart",
    task: { title: "Fix the cart", stage: 0, provider: "local" },
  });
  expect(tidyEpicDecision({ action: "Done", summary: "All good" })).toEqual({
    action: "ready",
    summary: "All good",
  });
  // What it cannot repair is left for the check to refuse.
  expect(tidyEpicDecision({ action: "dance" })).toMatchObject({
    action: "dance",
  });
  expect(tidyEpicDecision("nonsense")).toBe("nonsense");
});

it("repairs a chat reply and turns an epic reference into its ID", () => {
  const id = "0b9f7c1e-1c2d-4e3f-8a9b-0c1d2e3f4a5b";
  expect(
    tidyChatDecision(
      {
        answer: "On it.",
        assignment: {
          agent: "QA Tester",
          prompt: "Check the totals.",
          epic: { id: "epic-shop-001", stage: "2" },
        },
      },
      [{ id, reference: "EPIC-shop-001" }],
    ),
  ).toEqual({
    reply: "On it.",
    assignment: {
      agentId: "QA Tester",
      title: "Check the totals.",
      prompt: "Check the totals.",
      epic: { id, stage: 2 },
    },
  });
  // An epic it was not offered is dropped rather than guessed.
  expect(
    tidyChatDecision({
      reply: "Ok",
      assignment: {
        agentId: "a",
        title: "T",
        prompt: "P",
        epic: { id: "EPIC-x-9" },
      },
    }),
  ).toMatchObject({ assignment: { epic: null } });
  expect(tidyChatDecision("Three tasks are waiting for you.")).toEqual({
    reply: "Three tasks are waiting for you.",
    assignment: null,
  });
  expect(tidyChatDecision({ reply: "Hi", assignment: {} })).toEqual({
    reply: "Hi",
    assignment: null,
  });
});

it("keeps a specialist plan usable when checks or the summary are missing", () => {
  expect(
    tidyPlan({
      plan: [{ step: "Read cart.ts" }, "Change the total"],
      extra: 1,
    }),
  ).toEqual({
    summary: "Read cart.ts",
    steps: ["Read cart.ts", "Change the total"],
    validation: [
      "Report the checks you ran and anything you could not verify.",
    ],
  });
  expect(
    tidyPlan({ summary: "S", steps: "One step", validation: ["V"] }),
  ).toEqual({
    summary: "S",
    steps: ["One step"],
    validation: ["V"],
  });
  // No steps at all stays empty, so the plan is still refused.
  expect(tidyPlan({ summary: "S" })).toMatchObject({ steps: [] });
});
