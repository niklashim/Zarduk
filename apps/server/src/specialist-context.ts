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

export function executionTaskPrompt(task: Task) {
  // Re-render older saved plans too, without changing their history or scope.
  const prompt = task.intake?.plan
    ? reviewedTaskPrompt(task.intake.originalPrompt, task.intake.plan)
    : task.prompt;
  if (
    task.assignment?.readOnly !== false ||
    task.assignment.permissions.tools !== "project"
  )
    return prompt;
  const evidence = `\n\nROOM CHAT EVIDENCE: For a visual change, if a browser or screenshot tool is already available, capture the actual result and save up to three PNG, JPEG, or WebP screenshots (4 MB each) in ${screenshotFolder(task.id)}/. Report what you actually verified. Never fabricate screenshots.`;
  const limit = task.intake?.plan ? reviewedTaskMaxChars : 16000;
  return prompt.length + evidence.length <= limit ? prompt + evidence : prompt;
}
