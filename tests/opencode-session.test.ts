import { expect, it } from "vitest";
import {
  selectSubscriptionModel,
  subscriptionModels,
  sessionFailure,
  sessionMessages,
  subscriptionLimit,
  documentationUrls,
  executionRules,
  specialistSessionPrompt,
} from "../apps/server/src/opencode-session.js";

const model = (id: string, serviceTier?: string) => ({
  id,
  providerID: "openai",
  enabled: true,
  tools: true,
  status: "active",
  serviceTier,
});
it("tells the assigned specialist to execute after admission and distinguishes profile workflow from owner scope", () => {
  const prompt = specialistSessionPrompt(
    "/workspaces/game",
    {
      prompt: "OWNER REQUEST:\nReview the courtyard material.",
      assignment: {
        instructions:
          "Require docs/AGENT_TEAM.md and three independent agents.",
        readOnly: true,
        permissions: { tools: "restricted" },
      },
    },
    [],
  );
  expect(prompt).toMatch(/^Execute the task now/);
  expect(prompt).toContain("Zarduk has completed the approval checks");
  expect(prompt).toContain(
    "optional unless required by the owner or applicable workspace instructions",
  );
  expect(prompt).toContain("Read-only analysis; do not edit files.");
  expect(prompt).toContain(
    "SAVED SPECIALIST PROFILE:\nRequire docs/AGENT_TEAM.md",
  );
  expect(prompt).toContain(
    "TASK SCOPE:\nOWNER REQUEST:\nReview the courtyard material.",
  );
});
it("prefers newest standard GPT Sol regardless of catalog order and skips service-tier variants", () => {
  const catalog = [
    model("gpt-6-sol"),
    model("gpt-6.2-sol"),
    model("gpt-6.1-sol"),
    model("gpt-5.6-luna-flex", "flex"),
    model("gpt-6.2-sol-fast", "priority"),
    model("gpt-6.2-sol-ultrafast", "ultrafast"),
  ];
  expect(selectSubscriptionModel(catalog).id).toBe("gpt-6.2-sol");
  expect(selectSubscriptionModel([...catalog].reverse()).id).toBe(
    "gpt-6.2-sol",
  );
  expect(subscriptionModels(catalog).map((m) => m.id)).toEqual([
    "gpt-6-sol",
    "gpt-6.2-sol",
    "gpt-6.1-sol",
  ]);
  expect(() =>
    selectSubscriptionModel(catalog, "openai/gpt-5.6-luna-flex"),
  ).toThrow(/unsupported service tier/);
  expect(selectSubscriptionModel(catalog, "openai/gpt-6-sol").id).toBe(
    "gpt-6-sol",
  );
});
it("never falls back to an unrelated or unavailable subscription model", () => {
  expect(() =>
    selectSubscriptionModel([model("gpt-6-astra"), model("gpt-6-sol-flex")]),
  ).toThrow(/No standard GPT Sol or Codex/);
  expect(() =>
    selectSubscriptionModel([{ ...model("gpt-6-sol"), enabled: false }]),
  ).toThrow();
  expect(() => selectSubscriptionModel([model("gpt-6-sol", "flex")])).toThrow();
  expect(() =>
    selectSubscriptionModel([model("gpt-6-sol")], "openai/missing"),
  ).toThrow(/unavailable/);
});
it("reports actual assistant and idle provider errors without response bodies or credentials", () => {
  const error = {
    type: "provider.invalid-request",
    message: "Unsupported service_tier: flex",
    response: {
      body: "private response",
      headers: { Authorization: "do-not-log" },
    },
  };
  expect(
    sessionFailure(
      [
        { type: "assistant", content: [], error },
        { type: "idle", error },
      ],
      {},
    ),
  ).toBe("OpenCode (provider.invalid-request): Unsupported service_tier: flex");
  expect(sessionFailure([], { error })).not.toContain("private response");
  expect(
    sessionFailure(
      [{ error: { message: "api_key=abcdefghijklmnopqrstuvwx" } }],
      {},
    ),
  ).toContain("[REDACTED SECRET]");
  expect(
    sessionFailure(
      [
        {
          type: "assistant",
          content: [{ type: "text", text: "ordinary text" }],
        },
      ],
      {},
    ),
  ).toBeUndefined();
});
it("permits read-only official news sources only for the topic requested", () => {
  const docker = documentationUrls("Lets check on the latest docker news");
  expect(docker).toContain("https://www.docker.com/blog/*");
  expect(docker).not.toContain("https://kubernetes.io/*");
  expect(documentationUrls("latest k8s news")).toContain(
    "https://kubernetes.io/*",
  );
  expect(documentationUrls("review a local Dockerfile")).toEqual([]);
  expect(documentationUrls("read https://attacker.example/news")).toEqual([]);
});

it("project mode enables terminal, public internet and AGENTS.md; restricted agents may read but not edit AGENTS.md", () => {
  const denied = ["AGENTS.md", "*/AGENTS.md", ".env*", "*/.ssh/*"];
  const project = executionRules(false, "project", denied, []),
    restricted = executionRules(true, "restricted", denied, []);
  expect(project).toContainEqual({
    action: "shell",
    resource: "*",
    effect: "allow",
  });
  expect(project).toContainEqual({
    action: "webfetch",
    resource: "*",
    effect: "allow",
  });
  expect(
    project.some(
      (r) => r.resource.endsWith("AGENTS.md") && r.effect === "deny",
    ),
  ).toBe(false);
  expect(project).toContainEqual({
    action: "read",
    resource: ".env*",
    effect: "deny",
  });
  expect(
    restricted.some((r) => r.action === "shell" && r.effect === "allow"),
  ).toBe(false);
  // Read-only agents may read the project guidance they're told to follow,
  // but never edit it, and credentials stay unreadable.
  expect(restricted).not.toContainEqual({
    action: "read",
    resource: "AGENTS.md",
    effect: "deny",
  });
  expect(restricted).toContainEqual({
    action: "edit",
    resource: "AGENTS.md",
    effect: "deny",
  });
  expect(restricted).toContainEqual({
    action: "read",
    resource: ".env*",
    effect: "deny",
  });
  expect(() => executionRules(true, "project", denied, [])).toThrow(/writable/);
});

it("falls back only for provider quota and rate limits", () => {
  expect(subscriptionLimit({ status: 429 })).toBe(true);
  expect(subscriptionLimit({ code: "insufficient_quota" })).toBe(true);
  expect(subscriptionLimit(Error("You've hit your usage limit."))).toBe(true);
  expect(subscriptionLimit({ status: 401 })).toBe(false);
  expect(subscriptionLimit(Error("context length exceeded"))).toBe(false);
});

it("reads a long session transcript page by page instead of only its start", async () => {
  const all = Array.from({ length: 450 }, (_, i) => ({ id: `m${i}` }));
  const queries: string[] = [];
  const list = async (query: string) => {
    queries.push(query);
    const params = new URLSearchParams(query);
    // Like OpenCode: a cursor replaces `order`, and sending both is an error.
    if (params.has("cursor") && params.has("order")) throw Error("bad request");
    const start = Number(params.get("cursor") || 0);
    return {
      data: all.slice(start, start + 200),
      cursor: { next: String(start + 200) },
    };
  };
  const { messages, truncated } = await sessionMessages(list);
  expect(messages).toHaveLength(450);
  expect(messages.at(-1)).toEqual({ id: "m449" });
  expect(truncated).toBe(false);
  expect(queries).toEqual([
    "limit=200&order=asc",
    "limit=200&cursor=200",
    "limit=200&cursor=400",
  ]);
  // Past the page limit the caller is told the transcript is incomplete.
  expect(await sessionMessages(list, 2)).toMatchObject({ truncated: true });
  expect((await sessionMessages(async () => ({}))).messages).toEqual([]);
});
