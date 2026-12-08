import Anthropic from "@anthropic-ai/sdk";
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fail } from "./organization.js";

// The only Claude call is a short brief rewrite, so the small model is enough.
// ANTHROPIC_MODEL overrides it.
export const DEFAULT_CLAUDE_MODEL = "claude-haiku-5-5";

/**
 * Where `ant auth login` keeps profiles. The SDK reads the same directory, so
 * a Console sign-in needs no key in .env.
 */
export function claudeConfigDir() {
  if (process.env.ANTHROPIC_CONFIG_DIR) return process.env.ANTHROPIC_CONFIG_DIR;
  if (process.platform === "win32" && process.env.APPDATA)
    return path.join(process.env.APPDATA, "Anthropic");
  return path.join(os.homedir(), ".config", "anthropic");
}

/** True when a Console sign-in left credentials (never reads their contents). */
export function hasClaudeSignIn() {
  try {
    return readdirSync(path.join(claudeConfigDir(), "credentials")).some((f) =>
      f.endsWith(".json"),
    );
  } catch {
    return false;
  }
}

export function claudeSettings() {
  const candidate = process.env.ANTHROPIC_MODEL?.trim() || "";
  const model = /^claude-[a-z0-9.-]+$/.test(candidate)
    ? candidate
    : DEFAULT_CLAUDE_MODEL;
  const auth: "api_key" | "console" | "none" =
    process.env.ANTHROPIC_API_KEY?.trim()
      ? "api_key"
      : hasClaudeSignIn()
        ? "console"
        : "none";
  return {
    claudeConfigured: auth !== "none",
    claudeModel: model,
    claudeAuth: auth,
  };
}

function client() {
  // An empty ANTHROPIC_API_KEY counts as unset, so the SDK falls through to
  // the signed-in Console profile.
  return new Anthropic({
    maxRetries: 1,
    // Resolve at call time so tests (and fetch instrumentation) can swap it.
    fetch: (url, init) => globalThis.fetch(url, init),
  });
}

// Server-side refusal fallbacks exist only on these models; others 400.
const supportsFallbacks = (model: string) =>
  /^claude-(fable-5-[12]|mythos-5-[12]|opus-5(-5)?|sonnet-5-5)$/.test(model);
// `effort` errors on Sonnet 4.5 / Haiku 4.5 and older.
const supportsEffort = (model: string) =>
  /^claude-(fable|mythos|opus|sonnet|haiku)-(5|4-[6-9])/.test(model);

function explain(error: unknown, auth: string): never {
  const signIn =
    auth === "console"
      ? "Sign in again from Connectors → Claude"
      : "Check ANTHROPIC_API_KEY";
  if (error instanceof Anthropic.AuthenticationError)
    fail(`Anthropic rejected the credentials (HTTP 401). ${signIn}.`, 502);
  if (error instanceof Anthropic.PermissionDeniedError)
    fail("Anthropic model access denied (HTTP 403).", 502);
  if (error instanceof Anthropic.NotFoundError)
    fail(
      "Anthropic model ID unavailable (HTTP 404). Check ANTHROPIC_MODEL.",
      502,
    );
  if (error instanceof Anthropic.RateLimitError)
    fail("Anthropic rate limit reached (HTTP 429). Try again shortly.", 502);
  if (error instanceof Anthropic.APIConnectionError)
    fail("Could not reach Anthropic. Check network access and try again.", 502);
  if (error instanceof Anthropic.APIError)
    fail(`Anthropic request declined (HTTP ${error.status}).`, 502);
  // The SDK found no usable credential (or the stored sign-in expired).
  fail(`No usable Claude credentials. ${signIn}.`, 409);
}

export async function requestClaudeBrief(prompt?: string) {
  const { claudeConfigured, claudeModel, claudeAuth } = claudeSettings();
  if (!claudeConfigured)
    fail(
      "Sign in with a Claude Console account in Connectors → Claude (or run npm run claude:login), or set ANTHROPIC_API_KEY in .env, then try again.",
      409,
    );
  const anthropic = client();
  if (prompt === undefined) {
    // Verifies credentials and model access without generating any tokens.
    const model = await anthropic.models
      .retrieve(claudeModel, {}, { timeout: 10000 })
      .catch((e) => explain(e, claudeAuth));
    return { model: model.id, auth: claudeAuth };
  }
  const response = await anthropic.beta.messages
    .create(
      {
        model: claudeModel,
        max_tokens: 16000,
        ...(supportsEffort(claudeModel)
          ? { output_config: { effort: "low" as const } }
          : {}),
        ...(supportsFallbacks(claudeModel)
          ? {
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default" as const,
            }
          : {}),
        system:
          "Rewrite the owner's request as one concise, standalone task brief for a specialist. Preserve constraints and include a practical completion check. Return only the brief.",
        messages: [{ role: "user", content: prompt }],
      },
      { timeout: 120000 },
    )
    .catch((e) => explain(e, claudeAuth));
  if (response.stop_reason === "refusal")
    fail("Claude declined to rewrite this request.", 502);
  if (response.stop_reason !== "end_turn")
    fail("Claude did not return a complete brief. Try a shorter request.", 502);
  const brief = response.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
  if (!brief) fail("Claude returned an empty brief.", 502);
  return { model: response.model || claudeModel, brief };
}
