import { z } from "zod";
import type { Store } from "./store.js";

/**
 * How far Zarduk goes without the owner:
 * - commitMode: what happens to a finished task's file changes. "auto"
 *   commits them, "review" holds them under History until the owner decides,
 *   "off" leaves them uncommitted.
 * - localFallback: whether a Cloud run that hits its usage limit continues on
 *   the local model (with a compact profile). Off unless the owner opts in.
 */
export type CommitMode = "auto" | "review" | "off";
export const automationInput = z
  .object({
    commitMode: z.enum(["auto", "review", "off"]).optional(),
    localFallback: z.boolean().optional(),
    learnNotes: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((value) => value !== undefined));

export function automation(store: Store) {
  return {
    commitMode: store.setting<CommitMode>("git:commitMode", "auto"),
    localFallback: store.setting<boolean>("cloud:localFallback", false),
    // Agents may suggest lasting project notes for AGENTS.md (owner decides).
    learnNotes: store.setting<boolean>("guidance:learnNotes", true),
  };
}

/**
 * The fallback choice for code that has no store at hand (calls to the
 * worker's manager endpoint). Kept in step with the saved setting.
 */
export const automationState = { localFallback: false };
export function syncAutomation(store: Store) {
  automationState.localFallback = automation(store).localFallback;
}

/** Per-project commit options. */
export type GitOptions = {
  /** Command that must succeed before a task's changes are committed. */
  check: string;
  /** Commit an epic's stages to their own branch, merged at sign-off. */
  epicBranches: boolean;
};
export const gitOptionsInput = z
  .object({
    check: z
      .string()
      .trim()
      .max(300)
      .refine((v) => !/[\n\r\0]/.test(v), "One line only"),
    epicBranches: z.boolean(),
  })
  .strict();
export function gitOptions(store: Store, projectId: string): GitOptions {
  return store.setting<GitOptions>(`git:options:${projectId}`, {
    check: "",
    epicBranches: false,
  });
}
