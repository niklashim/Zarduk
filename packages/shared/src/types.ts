import { z } from "zod";
import type {
  AssignmentSnapshot,
  Organization,
  Usage,
} from "./organization.js";

export const states = [
  "draft",
  "waiting_dependency",
  "connecting",
  "queued",
  "awaiting_approval",
  "running",
  "validating",
  "completed",
  "failed",
  "cancelled",
  "blocked",
  "interrupted",
] as const;
export type TaskState = (typeof states)[number];
export const terminal = new Set<TaskState>([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
export const executionModes = ["auto", "local", "codex"] as const;
export type ExecutionMode = (typeof executionModes)[number];
export const taskInput = z
  .object({
    projectId: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(160),
    prompt: z.string().trim().min(1).max(16000),
    provider: z.enum(["local", "cloud"]).default("local"),
    executionMode: z.enum(executionModes).optional(),
    agentId: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,79}$/)
      .optional(),
    proposalId: z.string().uuid().optional(),
    checkpoint: z.boolean().default(false),
    risk: z.enum(["low", "high"]).default("low"),
    dependencies: z.array(z.string().uuid()).max(64).default([]),
    priority: z.number().int().min(0).max(100).default(50),
    projectAgentId: z.string().max(80).optional(),
    model: z.string().min(1).max(160).optional(),
    executionTool: z.enum(["opencode", "godot", "ollama", "codex"]).optional(),
    validateAfter: z.boolean().default(false),
    departmentId: z.string().max(100).optional(),
    agentInstanceId: z.string().max(100).optional(),
  })
  .strict();
export type TaskInput = z.infer<typeof taskInput>;
export interface FileChange {
  path: string;
  kind: "added" | "modified" | "deleted";
}
export interface Epic {
  requestId: string;
  phase:
    | "queued"
    | "coordinating"
    | "working"
    | "awaiting_owner"
    | "blocked"
    | "cancelled"
    | "closed";
  outline: string[];
  activeTaskId?: string;
  managerCodex: boolean;
  reviewTurn?: number;
  approvedManagerModel?: string;
  managerModel?: string;
  localAfterQuota?: boolean;
  /** Branch this epic's stages are committed to, and where it started. */
  branch?: string;
  baseBranch?: string;
  /** Merge commit made when the owner signed the epic off. */
  mergedCommit?: string;
  summary?: string;
  /** Owner feedback the Project Manager has not acted on yet. */
  feedback?: string;
  /** Earlier feedback already turned into work (most recent last, max 5). */
  addressedFeedback?: string[];
}
export interface Task extends TaskInput {
  localFallbackRunId?: string;
  /** The Cloud run stopped at a usage limit after it had started work. */
  resumedAfterCloudLimit?: boolean;
  /** Commit made from this task's changes. */
  commitHash?: string;
  /** "pending": waiting for the owner under History. */
  commitState?: "pending" | "committed" | "skipped" | "failed";
  /** The project's check command did not pass, so the commit was held. */
  commitCheck?: { command: string; output: string };
  /** Commit that undid this task's commit when the owner reverted it. */
  revertCommitHash?: string;
  reference?: string;
  epic?: Epic;
  epicId?: string;
  epicStage?: number;
  result?: string;
  intake?: {
    requestId: string;
    fingerprint: string;
    originalPrompt: string;
    workflow?: "single";
    specialistId?: string;
    phase:
      | "queued"
      | "routing"
      | "queued_preparation"
      | "preparing"
      | "awaiting_review"
      | "failed";
    recoveredProposalId?: string;
    preparationModel?: string;
    managerApproval?: { model: string; approvedAt: string };
    preparationUsage?: { inputTokens?: number; outputTokens?: number };
    plan?: { summary: string; steps: string[]; validation: string[] };
  };
  assignment?: AssignmentSnapshot;
  requestedDepartmentId?: string;
  queueReason?: string | null;
  usage?: Usage;
  legacyAgentId?: string;
  planId?: string;
  validation?: ValidationResult;
  diffs?: { path: string; patch: string; unavailable?: string }[];
  reviewState?: "pending" | "accepted" | "needs_changes";
  reviewedAt?: string;
  approvalType?: "cloud" | "risk" | "review" | "manager";
  approvalDecision?:
    "approved_handoff" | "approved_execution" | "approved_risk" | "rejected";
  preRunGit?: ProjectDetails["git"];
  routing?: RoutingDecision;
  checkpointRef?: string | null;
  approvedAt?: string | null;
  retryCount?: number;
  parentTaskId?: string;
  handoff?: string;
  id: string;
  state: TaskState;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  exitCode: number | null;
  sessionId: string | null;
  pid: number | null;
  error: string | null;
  changes: FileChange[];
  changeError: string | null;
  /** Set when the owner undid this task's file changes. */
  revertedAt?: string;
  /** Checkpoint of the state just before the revert (to undo the revert). */
  revertUndoRef?: string;
  model: string;
}
export interface StudioEvent {
  id: number;
  taskId: string | null;
  kind: string;
  message: string;
  createdAt: string;
}
export interface ChatMessage {
  departmentId?: string;
  id: string;
  projectId: string;
  role: "user" | "assistant";
  content: string;
  state: "streaming" | "completed" | "failed" | "interrupted";
  createdAt: string;
}
export interface Project {
  id: string;
  name: string;
  path: string;
  agentSource?: string;
}
export interface ProjectDetails extends Project {
  git: {
    available: boolean;
    branch: string | null;
    dirty: boolean | null;
    output: string;
  };
  godot?: string;
}
export interface StudioSettings {
  executionBackend: string;
  claudeConfigured: boolean;
  claudeModel: string;
  claudeAuth: "api_key" | "console" | "none";
  ollamaUrl: string;
  ollamaModel: string;
  opencodeModel: string;
  taskTimeoutMs: number;
  concurrency: number;
  cloudPolicy: string;
  shellPolicy: string;
  configuration: string;
}
export interface Health {
  ollama: {
    status: "online" | "offline" | "missing_model";
    /** The Project Manager's local model. */
    model: string;
    /** Default local model for specialists (agents may override). */
    specialistModel?: string;
    models: string[];
    error?: string;
    loaded?: {
      name: string;
      contextLength?: number;
      memoryBytes?: number;
      runner?: string;
    }[];
    /** Whether the OpenCode model really gets the context Studio expects. */
    context?: {
      model: string;
      required: number;
      pinned?: number;
      loaded?: number;
      gpuPercent?: number;
      status: "ok" | "unpinned" | "too_small";
    };
  };
  opencode: {
    backend?: string;
    status: "online" | "offline";
    version?: string;
    model: string;
    error?: string;
    /** Set while the worker waits to restart and register a new model. */
    restartPending?: string;
  };
  system: {
    scope: string;
    memoryUsed: number;
    memoryTotal: number;
    processMemory: number;
    cpuPercent: number;
    cores: number;
    platform: string;
  };
  godot: {
    status: "not_configured" | "available";
    version?: string;
    error?: string;
  };
  cloud: {
    status: "disabled" | "approval_required";
    quota: "Unavailable";
    executionVerified?: boolean;
  };
}
export interface Snapshot {
  workspaceEventStart?: number;
  organization?: Organization;
  clearedTaskIds?: string[];
  tasks: Task[];
  events: StudioEvent[];
  messages: ChatMessage[];
  projects: Project[];
  plans?: StudioPlan[];
  managerActivity?: string | null;
  autoApprovalScopes?: {
    departmentId: string;
    projectId: string;
    /** Missing on scopes saved before levels existed: treat as "all". */
    level?: "safe" | "all";
  }[];
}
export interface AgentDefinition {
  profileMarkdown?: string;
  instanceId?: string;
  departmentId?: string;
  templateId?: string;
  baseRole?: string;
  canonicalRole?: string;
  workspaceId?: string;
  skillIds?: string[];
  enabled?: boolean;
  id: string;
  description: string;
  instructions: string;
  source: string;
  discovered: boolean;
  /**
   * True when runs cannot change the workspace (no edit tools and no shell).
   * "Read + run commands" agents are not read-only: see `access`.
   */
  readOnly: boolean;
  /** Owner-facing access level; see permissionMode in organization.ts. */
  access?: "read" | "commands" | "edit" | "edit-restricted";
  /** Coordinator or specialist; derived from the stored legacy baseRole. */
  kind?: "coordinator" | "specialist";
  /** Display label from the discipline ("Engineering", "Coordinator", …). */
  roleLabel?: string;
  name?: string;
  specialty?: string;
  accent?: string;
  projectAgentIds?: string[];
  preferredModel?: string | null;
  capabilities?: {
    coding: boolean;
    validation: boolean;
    imageGeneration: boolean;
    audioGeneration: boolean;
  };
}
export interface RoutingDecision {
  reviewedAgents?: {
    id: string;
    name: string;
    templateId?: string;
    characters: number;
    digest: string;
  }[];
  departmentId?: string;
  agentInstanceId?: string;
  targetDepartmentId?: string;
  targetProjectId?: string;
  constraints?: string[];
  id: string;
  projectId: string;
  prompt: string;
  provider: "local" | "cloud";
  agentId: string;
  reason: string;
  modelProvider: "local" | "cloud";
  policyOverride: boolean;
  model: string;
  elapsedMs: number;
  createdAt: string;
  executionMode?: ExecutionMode;
}
export interface ValidationResult {
  id: string;
  projectId: string;
  state: "running" | "completed" | "failed" | "cancelled";
  exitCode: number | null;
  output: string;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  version: string;
  scope: string;
}
export const transitions: Record<TaskState, readonly TaskState[]> = {
  draft: [
    "queued",
    "waiting_dependency",
    "awaiting_approval",
    "cancelled",
    "failed",
  ],
  waiting_dependency: [
    "queued",
    "awaiting_approval",
    "cancelled",
    "blocked",
    "interrupted",
  ],
  connecting: ["running", "validating", "failed", "cancelled", "interrupted"],
  queued: [
    "awaiting_approval",
    "running",
    "blocked",
    "cancelled",
    "interrupted",
    "waiting_dependency",
    "connecting",
  ],
  awaiting_approval: [
    "draft",
    "queued",
    "waiting_dependency",
    "cancelled",
    "blocked",
    "interrupted",
  ],
  // waiting_dependency: an approved Codex handoff whose task has dependencies.
  blocked: ["queued", "waiting_dependency", "cancelled", "interrupted"],
  // queued: only when the worker refused before the run opened (see tasks.ts).
  running: [
    "queued",
    "validating",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
  ],
  validating: ["completed", "failed", "cancelled", "interrupted"],
  completed: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};
export function canTransition(from: TaskState, to: TaskState) {
  return transitions[from].includes(to);
}
export interface PlanItem {
  title: string;
  prompt: string;
  agentId: string;
  provider: "local" | "cloud";
  dependencies: number[];
  priority: number;
  risk: "low" | "high";
  executionTool: "opencode" | "godot" | "ollama" | "codex";
  reason: string;
}
export interface StudioPlan {
  departmentId?: string;
  id: string;
  projectId: string;
  request: string;
  state: "draft" | "activated" | "failed";
  items: PlanItem[];
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
  error?: string;
  model: string;
}
export function routeTask(provider: "local" | "cloud"): {
  allowed: boolean;
  reason: string;
} {
  return provider === "local"
    ? { allowed: true, reason: "Local Ollama only. No paid fallback." }
    : {
        allowed: false,
        reason:
          "Cloud execution is disabled in M1. Explicit approval support is planned for M2.",
      };
}
