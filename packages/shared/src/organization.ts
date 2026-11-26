import { z } from "zod";
import type { DevId } from "./devs.js";
export const id = z.string().regex(/^[a-z][a-z0-9_-]{0,99}$/);
export const tools = ["ollama", "opencode", "godot", "codex"] as const;
export const sensitiveCapabilities = [
  "ssh",
  "infrastructure_mutation",
  "terraform_apply",
  "kubernetes_mutation",
  "network_mutation",
  "secrets",
  "production_deploy",
] as const;
export const departmentSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(80),
    projectId: z.string().min(1).max(80),
    description: z.string().max(500).default(""),
    executionAccess: z.enum(["restricted", "project"]).optional(),
    accent: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .default("#a786d6"),
    disabled: z.boolean().default(false),
  })
  .strict();
export type Department = z.infer<typeof departmentSchema>;
export const sourceSchema = z
  .object({
    repository: z
      .string()
      .url()
      .refine(
        (value) => new URL(value).protocol === "https:",
        "Profile sources must use HTTPS",
      ),
    path: z.string().max(300),
    revision: z.string().max(100),
    license: z.literal("MIT"),
    licenseText: z.string().min(50).max(10000),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const templateSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(100),
    role: id,
    baseRole: z.enum([
      "dev_manager",
      "dev_gameplay",
      "dev_world",
      "dev_character",
      "dev_qa",
      "dev_art",
      "dev_audio",
    ]),
    specialty: z.string().max(1000),
    instructions: z.string().max(50000),
    version: z.string().max(100),
    readOnly: z.boolean(),
    discipline: z.string().max(80),
    skillIds: z.array(id).max(24).default([]),
    source: sourceSchema.optional(),
    importNotes: z.array(z.string().max(300)).max(10).optional(),
    retired: z.boolean().optional(),
    createdAt: z.string(),
  })
  .strict();
export type AgentTemplate = z.infer<typeof templateSchema>;
export const instanceSchema = z
  .object({
    id,
    templateId: id,
    departmentId: id,
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    removedAt: z.string().nullable().default(null),
    skillIds: z.array(id).max(24).default([]),
    preferredModel: z.string().min(1).max(160).nullable().default(null),
    preferredProvider: z.enum(["local", "cloud"]).default("local"),
    managerCodex: z.boolean().optional(),
    executionTool: z.enum(tools).default("opencode"),
    permissions: z
      .object({
        projectIds: z.array(z.string().max(80)).min(1).max(20),
        workspace: z.enum(["read", "edit"]).default("read"),
        tools: z.enum(["restricted", "project"]).optional(),
        sensitive: z.array(z.enum(sensitiveCapabilities)).max(7).default([]),
      })
      .strict(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
export type AgentInstance = z.infer<typeof instanceSchema>;
export * from "./permissions.js";
export const skillSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(100),
    discipline: z.string().max(80),
    description: z.string().max(1000),
    instructions: z.string().max(12000),
    retired: z.boolean().optional(),
    kind: z.enum(["instruction", "integration"]),
    integration: z
      .enum(["godot", "opencode", "ollama", "ssh", "kubernetes"])
      .optional(),
    dependencies: z.array(id).max(16).default([]),
    compatibleTools: z.array(z.enum(tools)).min(1).max(4),
    requiredPermissions: z
      .array(
        z.enum(["workspace_read", "workspace_edit", ...sensitiveCapabilities]),
      )
      .max(9)
      .default(["workspace_read"]),
    version: z.string().max(80),
    source: sourceSchema.optional(),
  })
  .strict();
export type AgentSkill = z.infer<typeof skillSchema>;
export const presetSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(100),
    skillIds: z.array(id).max(24),
  })
  .strict();
export type SkillPreset = z.infer<typeof presetSchema>;
export interface AssignmentSnapshot {
  localModel?: string;
  instanceId: string;
  instanceName: string;
  templateId: string;
  templateVersion: string;
  role: string;
  baseRole: DevId;
  departmentId: string;
  departmentName: string;
  skillIds: string[];
  instructions: string;
  readOnly: boolean;
  permissions: AgentInstance["permissions"];
}
export interface Organization {
  departments: Department[];
  templates: AgentTemplate[];
  instances: AgentInstance[];
  skills: AgentSkill[];
  presets: SkillPreset[];
}
export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  source: "ollama" | "opencode" | "codex";
  observations: number;
}
export { departmentOf, instanceOf } from "./context.js";
