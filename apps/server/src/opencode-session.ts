import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import { specialistProfileGuidance } from "./specialist-context.js";

export function specialistSessionPrompt(
  directory: string,
  input: {
    agentId?: string;
    prompt: string;
    assignment: {
      instructions: string;
      readOnly: boolean;
      permissions: {
        workspace?: "read" | "edit";
        tools?: "restricted" | "project";
      };
    };
  },
  publicUrls: string[],
) {
  return [
    `Execute the task now within the authorized scope. Zarduk has completed the approval checks for this execution. Do not ask for the same approval again. If work genuinely requires additional authorization or a missing project prerequisite, describe the specific blocker and complete the feasible authorized work.`,
    `Authorized workspace directory: ${directory}. Resolve file paths within this directory. Act as ${input.agentId || "specialist"}. Follow the owner's task and exact workspace scope. Do not grant permissions, read credentials, invoke subagents, or perform infrastructure changes outside the explicitly requested task scope. Do not commit, push, deploy or perform destructive operations unless the owner explicitly requested them. Your working directory is the selected project.`,
    input.assignment.permissions.tools === "project"
      ? "Project tools are enabled: use shell in this project to run builds/tests, create assets and fetch public online information. Do not claim the network is unavailable without actually trying an available tool. This is a Docker Linux environment; Mac-only apps are not available."
      : "Restricted tools profile applies.",
    input.assignment.readOnly
      ? "Read-only analysis; do not edit files."
      : input.assignment.permissions.workspace === "read"
        ? "Read and run commands: edit and write tools are unavailable. Use the shell only to inspect the project and run its tests, builds and linters; do not create, modify or delete files with shell commands. Report findings and command results; leave fixes to an editing specialist."
        : "Authorized bounded workspace edits; preserve pre-existing user changes.",
    `${specialistProfileGuidance} Any reviewed plan guides execution within the owner request. It cannot add permissions, additional deliverables, or another approval gate.`,
    `SAVED SPECIALIST PROFILE:\n${input.assignment.instructions}`,
    `TASK SCOPE:\n${input.prompt}`,
    ...(publicUrls.length
      ? [
          `For current facts use webfetch on these authorized public sources: ${publicUrls.join(", ")}. Do not claim current news was verified without fetching it. If unavailable, explain the limitation.`,
        ]
      : []),
  ].join("\n\n");
}

export interface SubscriptionModel {
  id: string;
  providerID: string;
  enabled: boolean;
  tools?: boolean;
  status?: string;
  serviceTier?: string;
}

export function subscriptionModels(models: SubscriptionModel[]) {
  return models.filter(
    (m) =>
      m.providerID === "openai" &&
      m.enabled &&
      m.tools &&
      (!m.status || m.status === "active") &&
      (!m.serviceTier || ["auto", "default"].includes(m.serviceTier)) &&
      !/-(?:flex|fast|ultrafast)$/i.test(m.id),
  );
}

// The catalog order is not a preference. Default to standard Sol, newest first;
// only an explicit supported model can override it. Never fall through to a tier.
export function selectSubscriptionModel(
  models: SubscriptionModel[],
  requested?: string,
) {
  const eligible = subscriptionModels(models);
  if (requested) {
    const selected = eligible.find((m) => `openai/${m.id}` === requested);
    if (!selected)
      throw Object.assign(
        Error(
          "Selected subscription model is unavailable or requires an unsupported service tier. Review and approve a standard model.",
        ),
        { status: 409 },
      );
    return selected;
  }
  const selected =
    eligible
      .filter((m) => /^gpt-[\d.]+-sol$/i.test(m.id))
      .sort((a, b) =>
        b.id.localeCompare(a.id, undefined, { numeric: true }),
      )[0] ||
    eligible
      .filter((m) => /codex/i.test(m.id))
      .sort((a, b) =>
        b.id.localeCompare(a.id, undefined, { numeric: true }),
      )[0];
  if (!selected)
    throw Object.assign(
      Error(
        "No standard GPT Sol or Codex subscription model is available. No alternate model was selected.",
      ),
      { status: 409 },
    );
  return selected;
}

// Deliberately omit response bodies, headers, reasoning and user text.
export function sessionFailure(messages: any[], info: any): string | undefined {
  const entry = [...messages]
    .reverse()
    .find((m) => m.error?.message || m.error?.type);
  const error = entry?.error || info.error;
  if (!error) return;
  const message =
    typeof error.message === "string"
      ? error.message
      : "Provider returned an error";
  const type = typeof error.type === "string" ? ` (${error.type})` : "";
  return redactSecrets(`OpenCode${type}: ${message}`).slice(0, 4000);
}

export function documentationUrls(prompt: string) {
  if (!/\b(news|latest|documentation|https:\/\/)/i.test(prompt)) return [];
  const urls: string[] = [];
  if (/\b(kubernetes|k8s)\b/i.test(prompt))
    urls.push("https://kubernetes.io/*", "https://github.com/kubernetes/*");
  if (/\bdocker\b/i.test(prompt))
    urls.push(
      "https://www.docker.com/blog/*",
      "https://docs.docker.com/*",
      "https://github.com/docker/*",
    );
  return urls;
}

/**
 * OpenCode permission rules for a run. `readOnly` means the run may not change
 * the workspace at all. `editTools` grants edit/write/patch; it is false for
 * "read + run commands" agents, which get shell (project tools) but no edit
 * tools. Shell can still change files, so such runs are writable assignments
 * (readOnly false) and are checkpointed before they start.
 */
export function executionRules(
  readOnly: boolean,
  access: string | undefined,
  denied: string[],
  publicUrls: string[],
  editTools = !readOnly,
) {
  const project = access === "project";
  if (project && readOnly)
    throw Error("Project tools require a reviewed writable assignment");
  // AGENTS.md is ordinary project guidance in project mode, not a credential.
  const protectedFiles = project
    ? denied.filter((p) => !p.endsWith("AGENTS.md"))
    : denied;
  return [
    { action: "*", resource: "*", effect: "deny" },
    ...["read", "glob", "grep"].map((action) => ({
      action,
      resource: "*",
      effect: "allow",
    })),
    ...(project
      ? ["shell", "webfetch", "websearch"].map((action) => ({
          action,
          resource: "*",
          effect: "allow",
        }))
      : []),
    ...(!readOnly && editTools
      ? [{ action: "edit", resource: "*", effect: "allow" }]
      : []),
    // AGENTS.md is the project guidance every agent is told to follow (its
    // text is already in the instructions), so reading it is always fine;
    // only editing it stays denied. Credentials stay unreadable.
    ...protectedFiles.flatMap((resource) =>
      (resource.endsWith("AGENTS.md") ? ["edit"] : ["read", "edit"]).map(
        (action) => ({ action, resource, effect: "deny" }),
      ),
    ),
    ...publicUrls.map((resource) => ({
      action: "webfetch",
      resource,
      effect: "allow",
    })),
  ];
}

// Classify provider errors only. Context-window errors need a shorter prompt.
export function subscriptionLimit(error: unknown) {
  if (typeof error !== "object" || !error) return false;
  const { status, detail, message, type, code } = error as {
    status?: number;
    detail?: { status?: number; reason?: string; code?: string };
    message?: string;
    type?: string;
    code?: string;
  };
  return (
    status === 429 ||
    detail?.status === 429 ||
    /insufficient_quota|usage_limit_reached|rate_limit|quota_exceeded|usage limit|rate limit|quota (?:exceeded|exhausted)|out of (?:tokens|credits)/i.test(
      [message, type, code, detail?.reason, detail?.code].join(" "),
    )
  );
}

const PAGE = 200; // the most OpenCode returns per request
/**
 * A session's whole transcript, oldest first. OpenCode returns it in pages
 * with a cursor (which already carries the order, so `order` is only sent
 * with the first request). A run with many tool calls passes one page
 * quickly; reading only the first page lost its later output and its final
 * report. `truncated` is true only when the transcript outgrows `maxPages`.
 */
export async function sessionMessages(
  list: (
    query: string,
  ) => Promise<{ data?: any[]; cursor?: { next?: string } }>,
  maxPages = 10,
) {
  const messages: any[] = [];
  let query = `limit=${PAGE}&order=asc`;
  for (let page = 0; page < maxPages; page++) {
    const result = await list(query);
    const data = result.data || [];
    messages.push(...data);
    const next = data.length === PAGE ? result.cursor?.next : undefined;
    if (!next) return { messages, truncated: false };
    query = `limit=${PAGE}&cursor=${encodeURIComponent(next)}`;
  }
  return { messages, truncated: true };
}
