import { isCoordinator } from "../../../packages/shared/src/devs.js";
import type { AgentDefinition } from "../../../packages/shared/src/types.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";

// Sections that describe deliverables, tone or examples rather than what the
// agent is good at; they don't help the manager choose.
const NOISE =
  /example|template|deliverable|metric|communication|style|memory|learning|personality|identity|workflow process|advanced capabilit/i;

/**
 * A short, honest summary of an agent profile for routing: its opening
 * description plus its section headings. Full profiles (3–8K tokens each) are
 * sent only to the executing agent; sending every one to the manager filled a
 * local model's context before the request itself.
 */
export function profileSummary(markdown: string, limit = 520) {
  const text = markdown.replace(/```[\s\S]*?```/g, "");
  const intro =
    text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p.length > 40 && !p.startsWith("#") && !p.startsWith("|"))
      ?.replace(/[*_`>]/g, "")
      .replace(/\s+/g, " ") || "";
  const focus = [...text.matchAll(/^#{2,3}\s+(.+)$/gm)]
    .map((m) => m[1].replace(/[*_`#]|[\u{1F300}-\u{1FAFF}☀-➿]/gu, "").trim())
    .filter((h) => h && !NOISE.test(h))
    .slice(0, 8);
  const summary = [intro, focus.length ? `Focus: ${focus.join("; ")}.` : ""]
    .filter(Boolean)
    .join(" ");
  return summary.length > limit
    ? summary.slice(0, limit - 1).trimEnd() + "…"
    : summary;
}

export function managerProfiles(agents: AgentDefinition[]) {
  return redactSecrets(
    agents
      .map((a) =>
        JSON.stringify({
          id: a.id,
          name: a.name,
          department: a.departmentId,
          workspace: a.workspaceId,
          coordinationOnly: isCoordinator(a),
          specialty: a.specialty || a.description,
          access:
            a.access === "commands"
              ? "read and run commands (tests, builds); no edits"
              : a.readOnly
                ? "read-only"
                : "can edit",
          skills: a.skillIds || [],
          capabilities: a.capabilities,
          profileSummary: profileSummary(
            a.profileMarkdown || a.instructions || "",
          ),
        }),
      )
      .join("\n"),
  );
}
