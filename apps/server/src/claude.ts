import { z } from "zod";
import { fail } from "./organization.js";

export function claudeSettings() {
  const candidate = process.env.ANTHROPIC_MODEL?.trim() || "";
  const model = /^claude-[a-z0-9.-]+$/.test(candidate) ? candidate : "";
  return {
    claudeConfigured: Boolean(process.env.ANTHROPIC_API_KEY?.trim() && model),
    claudeModel: model,
  };
}

export async function requestClaudeBrief(prompt?: string) {
  const { claudeConfigured, claudeModel } = claudeSettings();
  if (!claudeConfigured)
    fail(
      "Set ANTHROPIC_API_KEY and a Claude model ID in ANTHROPIC_MODEL, then restart Studio.",
      409,
    );
  const generating = prompt !== undefined;
  const response = await fetch(
    "https://api.anthropic.com/v1/" +
      (generating ? "messages" : "models/" + encodeURIComponent(claudeModel)),
    {
      method: generating ? "POST" : "GET",
      redirect: "error",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY!.trim(),
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(generating ? 60000 : 10000),
      body: generating
        ? JSON.stringify({
            model: claudeModel,
            max_tokens: 768,
            system:
              "Rewrite the owner's request as one concise, standalone task brief for a specialist. Preserve constraints and include a practical completion check. Return only the brief.",
            messages: [{ role: "user", content: prompt }],
          })
        : undefined,
    },
  ).catch(() =>
    fail("Could not reach Anthropic. Check network access and try again.", 502),
  );
  if (!response.ok) {
    const description =
      (
        {
          401: "API key rejected",
          403: "model access denied",
          404: "model ID unavailable",
          429: "rate limit reached",
        } as Record<number, string>
      )[response.status] || "request declined";
    fail(`Anthropic ${description} (HTTP ${response.status}).`, 502);
  }
  const value = await response
    .json()
    .catch(() => fail("Anthropic returned an unreadable response.", 502));
  if (!generating) {
    if (!z.object({ id: z.string().min(1) }).safeParse(value).success)
      fail("Unexpected Anthropic model response.", 502);
    return { model: claudeModel };
  }
  const result = z
    .object({
      content: z.array(
        z.object({ type: z.string(), text: z.string().optional() }),
      ),
      stop_reason: z.string(),
    })
    .safeParse(value);
  if (!result.success || result.data.stop_reason !== "end_turn")
    fail("Claude did not return a complete brief. Try a shorter request.", 502);
  const brief = result.data.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
  if (!brief) fail("Claude returned an empty brief.", 502);
  return { model: claudeModel, brief };
}
