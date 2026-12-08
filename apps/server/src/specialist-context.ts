import type { Task } from "../../../packages/shared/src/types.js";
import { screenshotFolder } from "./conversation-screenshots.js";

export const specialistPlanMaxChars = 64_000;
// Leave room for the original request and numbered section headings.
export const reviewedTaskMaxChars = 80_000;

// Keep the opening findings and closing checks when a long report needs an excerpt.
export function excerpt(value: string | null | undefined, limit: number) {
  if (!value || value.length <= limit) return value;
  const head = Math.floor((limit - 5) / 2);
  return value.slice(0, head) + " […] " + value.slice(-(limit - head - 5));
}

export const specialistProfileGuidance =
  "Use the saved profile for domain expertise. Its example workflows, handoff files, deadlines and staffing are optional unless required by the owner or applicable workspace instructions. A missing profile-only template or an unavailable subagent is not a prerequisite for work you can do yourself. Never claim independent reviews or tool results you did not obtain.";

export function reviewedTaskPrompt(
  request: string,
  plan: NonNullable<NonNullable<Task["intake"]>["plan"]>,
) {
  return [
    `OWNER REQUEST:\n${request}`,
    `SPECIALIST PLAN (guidance within the owner request and authorized permissions):\n${plan.summary}\n${plan.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}\nValidation:\n${plan.validation.map((check) => `- ${check}`).join("\n")}`,
  ].join("\n\n");
}

const CONTINUE_NOTE =
  "\n\nCONTINUE: An earlier run of this task stopped partway. Look at the current state of the files first, keep the work that is already done, and finish what remains.";

export function executionTaskPrompt(task: Task) {
  // Re-render older saved plans too, without changing their history or scope.
  const prompt =
    (task.intake?.plan
      ? reviewedTaskPrompt(task.intake.originalPrompt, task.intake.plan)
      : task.prompt) + (task.resumedAfterCloudLimit ? CONTINUE_NOTE : "");
  if (
    task.assignment?.readOnly !== false ||
    task.assignment.permissions.tools !== "project"
  )
    return prompt;
  const evidence = `\n\nROOM CHAT EVIDENCE: For a visual change, if a browser or screenshot tool is already available, capture the actual result and save up to three PNG, JPEG, or WebP screenshots (4 MB each) in ${screenshotFolder(task.id)}/. Report what you actually verified. Never fabricate screenshots.`;
  const limit = task.intake?.plan ? reviewedTaskMaxChars : 16000;
  return prompt.length + evidence.length <= limit ? prompt + evidence : prompt;
}

/** Shorten a profile to `limit` characters, dropping code examples first. */
export function fitProfile(markdown: string, limit: number) {
  if (markdown.length <= limit) return markdown;
  const lean = markdown.replace(/```[\s\S]*?```/g, "(example omitted)");
  if (lean.length <= limit) return lean;
  return (
    lean.slice(0, Math.max(0, limit - 80)).trimEnd() +
    "\n\n(Profile shortened to fit the model's context window.)"
  );
}

const ROLE_PROFILE = "## Your role profile\n";
/** The same instructions with another role profile (guidance and skills kept). */
export function withRoleProfile(instructions: string, profile: string) {
  const at = instructions.lastIndexOf(ROLE_PROFILE);
  return at < 0
    ? instructions
    : instructions.slice(0, at + ROLE_PROFILE.length) + profile;
}
/**
 * Local models: keep the role profile to about 15% of the context window
 * (≈4 chars/token): ~2.5K tokens at 16K, ~4.9K at 32K. OpenCode's own prompt
 * and tools take ~2.6K tokens (measured) and the reply ~2K, so the rest stays
 * free for the task and the files it reads. Project guidance and skills, which come
 * first, are never trimmed here.
 */
export function fitRoleProfile(instructions: string, contextTokens: number) {
  const at = instructions.lastIndexOf(ROLE_PROFILE);
  const limit = Math.max(6000, Math.round(contextTokens * 0.6));
  if (at < 0) return fitProfile(instructions, limit * 2);
  const head = instructions.slice(0, at + ROLE_PROFILE.length);
  return head + fitProfile(instructions.slice(at + ROLE_PROFILE.length), limit);
}

/**
 * Keep the newest chat messages that fit `budget` characters. A local manager
 * call that outgrows the pinned context window makes Ollama reload the model
 * at a larger one (and again for the next task), and hosted calls pay for
 * every character, so old turns are dropped instead.
 */
export function fitHistory<T extends { content: string }>(
  history: T[],
  budget: number,
): T[] {
  const kept: T[] = [];
  let left = budget;
  for (const message of [...history].reverse()) {
    if (message.content.length > left) {
      // Keep the start and end of the most recent turn rather than nothing.
      if (!kept.length && left > 400)
        kept.push({ ...message, content: excerpt(message.content, left)! });
      break;
    }
    left -= message.content.length;
    kept.push(message);
  }
  return kept.reverse();
}
