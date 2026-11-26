/** Agent access levels. No runtime dependencies, so the web app can use it. */
type Permissions = {
  workspace: "read" | "edit";
  tools?: "restricted" | "project";
};
/**
 * The three owner-facing access levels:
 * - read: read and search files only.
 * - commands: read files and run shell commands (tests, builds, linters); no
 *   edit/write tools. Commands can still change files, so these runs are
 *   treated as writable for consent and always checkpointed first.
 * - edit: read, edit files and run commands.
 * `edit-restricted` (edit tools without shell) is an older combination that
 * stays valid for saved agents but is no longer offered for new ones.
 */
export type PermissionMode = "read" | "commands" | "edit" | "edit-restricted";
export function permissionMode(p: Permissions): PermissionMode {
  if (p.workspace === "edit")
    return p.tools === "project" ? "edit" : "edit-restricted";
  return p.tools === "project" ? "commands" : "read";
}
export function permissionsForMode(
  mode: PermissionMode,
): Required<Permissions> {
  return {
    workspace: mode === "edit" || mode === "edit-restricted" ? "edit" : "read",
    tools: mode === "commands" || mode === "edit" ? "project" : "restricted",
  };
}
export const permissionModeLabels: Record<PermissionMode, string> = {
  read: "Read only",
  commands: "Read + run commands (tests, builds)",
  edit: "Read, edit and run commands",
  "edit-restricted": "Read and edit (no commands)",
};
/** Whether the agent gets OpenCode's edit/write/patch tools. */
export const canEditFiles = (p: Permissions) => p.workspace === "edit";
/**
 * Whether a run can change the workspace at all, by edit tools or by shell.
 * Such runs need owner consent and a pre-run checkpoint; assignment and
 * definition `readOnly` is the negation of this.
 */
export const mayChangeWorkspace = (p: Permissions) =>
  p.workspace === "edit" || p.tools === "project";
