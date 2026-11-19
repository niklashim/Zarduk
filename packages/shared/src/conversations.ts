import type { ExecutionMode } from "./types.js";

export interface ConversationPost {
  id: string;
  departmentId: string;
  projectId: string;
  epicId?: string;
  author: string;
  content: string;
  createdAt: string;
  state: "queued" | "responding" | "posted" | "failed";
  agentId?: string;
  replyTo?: string;
  taskId?: string;
  mentions?: { id: string; name: string }[];
  executionMode?: ExecutionMode;
  managerProvider?: "local" | "connectors" | "codex";
  model?: string;
  screenshots?: { name: string; url: string }[];
}
