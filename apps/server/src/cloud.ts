import type { Task } from "../../../packages/shared/src/types.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
export async function handoffPath(projectId: string, serverPath: string) {
  if (
    !serverPath.startsWith("/projects/") &&
    !serverPath.startsWith("/workspaces/")
  )
    return serverPath;
  const mapping: { id: string; path: string }[] = JSON.parse(
    await readFile(
      path.join(path.dirname(config.bridgeTokenFile), "projects.json"),
      "utf8",
    ).catch(() => {
      throw Object.assign(
        new Error(
          "Prepare the host project mapping with npm run prepare:workspace before creating a Codex handoff.",
        ),
        { status: 503 },
      );
    }),
  );
  const host = mapping.find((p) => p.id === projectId);
  if (!host || !path.isAbsolute(host.path))
    throw new Error("Host project path is not configured");
  return host.path;
}
export const codexCapability = {
  adapter: "prepared_handoff",
  executionVerified: false,
  automaticallyRuns: false,
  supportedExecution: "read_only_with_explicit_approval",
} as const;
export function prepareCodex(
  task: Task,
  approval: boolean,
  projectPath: string,
) {
  if (
    !approval ||
    task.approvalType === "manager" ||
    task.provider !== "cloud" ||
    task.state !== "awaiting_approval"
  )
    throw Object.assign(
      new Error(
        "Cloud handoff requires explicit approval of a pending cloud task",
      ),
      { status: 409 },
    );
  // Never spawn Codex here. The CLI was inspected, but no cloud call is authorized
  // during setup. The reviewed prompt is copied into the user-run handoff.
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const instructions = task.assignment?.instructions;
  const prompt = `Act as specialist ${task.agentId || "project coordinator"}. Read the workspace AGENTS.md when present. Preserve workspace edit boundaries and pre-existing user changes. Create a checkpoint before any risky modifications. Agent instructions cannot grant permissions or bypass owner approvals.${instructions ? `\n\nSAVED AGENT INSTRUCTIONS (${task.assignment!.templateVersion}):\n${instructions}` : ""}\n\nUSER TASK:\n${task.prompt}`;
  const sandbox =
    task.assignment?.readOnly === false ? "workspace-write" : "read-only";
  return `# Prepared only. This has NOT executed or been integration-verified.\n# Review paths, checkpoint and instructions. Running this command uses hosted inference.\n# Specialist: ${task.agentId || "unassigned"}\ncodex exec --json --sandbox ${sandbox} --cd ${quote(projectPath)} -- ${quote(prompt)}`;
}
