/**
 * Tidy what a model answered before it is checked. Managers reply in JSON,
 * and small local models (and hosted ones, which are not held to a reply
 * format) get the shape nearly right: a code fence around it, "LOCAL" for
 * "local", a stage as "1", a title a few characters too long, an extra key.
 * None of that changes what the model meant, so it is repaired here instead
 * of stopping the task. Answers that are really wrong (no task to assign, an
 * agent that does not exist) still fail, with a message the owner can act on.
 */

/** The JSON object in a reply, ignoring code fences and text around it. */
export function parseModelJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^\x60\x60\x60(?:json)?\s*/i, "")
    .replace(/\s*\x60\x60\x60$/, "");
  try {
    return JSON.parse(trimmed);
  } catch (error) {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) throw error;
    return JSON.parse(trimmed.slice(start, end + 1));
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const clip = (value: unknown, max: number) =>
  typeof value === "string"
    ? value.trim().slice(0, max)
    : typeof value === "number"
      ? String(value)
      : undefined;
const whole = (value: unknown, max: number) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
};
const firstLine = (text: string | undefined, max: number) =>
  text?.split("\n")[0].trim().slice(0, max);

/** An epic manager's decision in the shape the epic code checks. */
export function tidyEpicDecision(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const word = String(raw.action ?? "")
    .trim()
    .toLowerCase();
  const action = /^(assign|delegate|next)/.test(word)
    ? "assign"
    : /^(ready|done|complete|finish)/.test(word)
      ? "ready"
      : /^(block|stuck|cannot|can't)/.test(word)
        ? "blocked"
        : // No action named: a task to hand out means "assign".
          !word && isObject(raw.task)
          ? "assign"
          : word;
  const task = isObject(raw.task) ? raw.task : undefined;
  const prompt = clip(task?.prompt ?? task?.description ?? task?.brief, 4000);
  const title = clip(task?.title ?? task?.name, 140) || firstLine(prompt, 140);
  const outline = Array.isArray(raw.outline)
    ? raw.outline
        // The outline is shown to the model as {stage, title}; it may echo that.
        .map((item) =>
          clip(isObject(item) ? (item.title ?? item.name) : item, 180),
        )
        .filter((item): item is string => !!item)
        .slice(0, 12)
    : undefined;
  return {
    action,
    summary:
      clip(raw.summary ?? raw.reason ?? raw.message, 2000) ||
      (action === "assign" && title
        ? `Next: ${title}`
        : "The Project Manager gave no summary."),
    ...(outline?.length ? { outline } : {}),
    ...(task
      ? {
          task: {
            title,
            prompt: prompt || title,
            agentId: clip(
              task.agentId ?? task.agent ?? task.assignee ?? task.specialist,
              100,
            ),
            stage: whole(task.stage, 11),
            provider: /cloud|hosted|codex/i.test(String(task.provider))
              ? "cloud"
              : "local",
          },
        }
      : {}),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A chat manager's reply in the shape the chat code checks. `epics` are the
 * ones it was offered: a reference such as EPIC-shop-001 given where the ID
 * belongs is turned into that epic's ID.
 */
export function tidyChatDecision(
  raw: unknown,
  epics: { id: string; reference?: string }[] = [],
): unknown {
  // A bare sentence is a reply without an assignment.
  if (typeof raw === "string")
    return { reply: raw.trim().slice(0, 8000), assignment: null };
  if (!isObject(raw)) return raw;
  const step = isObject(raw.assignment) ? raw.assignment : undefined;
  const prompt = clip(step?.prompt ?? step?.description ?? step?.brief, 4000);
  const title = clip(step?.title ?? step?.name, 140) || firstLine(prompt, 140);
  const epic = isObject(step?.epic) ? step.epic : undefined;
  const named = clip(epic?.id ?? epic?.reference, 100);
  const epicId =
    named && UUID.test(named)
      ? named
      : epics.find(
          (item) =>
            named &&
            item.reference &&
            item.reference.toLowerCase() === named.toLowerCase(),
        )?.id;
  return {
    reply:
      clip(raw.reply ?? raw.answer ?? raw.message ?? raw.response, 8000) ||
      (title ? `I'll hand this to a specialist: ${title}` : undefined),
    assignment:
      step && (prompt || title)
        ? {
            agentId: clip(
              step.agentId ?? step.agent ?? step.assignee ?? step.specialist,
              100,
            ),
            title,
            prompt: prompt || title,
            epic: epicId
              ? { id: epicId, stage: whole(epic?.stage ?? epic?.index, 11) }
              : null,
          }
        : null,
  };
}

/** A specialist's plan (summary, steps, validation) in the shape that is checked. */
export function tidyPlan(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const list = (value: unknown) =>
    (Array.isArray(value) ? value : typeof value === "string" ? [value] : [])
      .map((item) =>
        clip(
          isObject(item)
            ? (item.step ?? item.title ?? item.description ?? item.check)
            : item,
          // The plan's total size is checked afterwards; nothing is cut here.
          64000,
        ),
      )
      .filter((item): item is string => !!item)
      .slice(0, 64);
  const steps = list(raw.steps ?? raw.plan ?? raw.tasks);
  const validation = list(raw.validation ?? raw.checks ?? raw.acceptance);
  return {
    summary: clip(raw.summary ?? raw.goal ?? raw.overview, 64000) || steps[0],
    steps,
    // A plan without checks still runs; the agent is asked to report them.
    validation: validation.length
      ? validation
      : ["Report the checks you ran and anything you could not verify."],
  };
}
