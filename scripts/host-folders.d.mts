export const HOST_MOUNT_ROOT: string;
export const REGISTRY_FILE: string;
export const OVERRIDE_MARKER: string;
export type SharedFolder = {
  id: string;
  name: string;
  hostPath: string;
  containerPath: string;
  addedAt: string;
};
export type Registry = { version: 1; folders: SharedFolder[] };
export type ShareOptions = { home: string; protectedPaths?: string[] };
export function shareRefusal(
  folder: string,
  options: ShareOptions,
): string | null;
export function resolveShareable(
  input: unknown,
  options: ShareOptions,
): Promise<string>;
export function browseHostFolder(
  input: unknown,
  options: ShareOptions,
): Promise<{
  path: string;
  parent: string | null;
  home: string;
  folders: { name: string; path: string }[];
  shareable: boolean;
  reason?: string;
}>;
export function slugify(name: string): string;
export function containerPathFor(hostPath: string): string;
export function parseRegistry(text: string): Registry;
export function readRegistry(file: string): Promise<Registry>;
export function writeRegistry(file: string, registry: Registry): Promise<void>;
export function addFolder(
  registry: Registry,
  hostPath: string,
  now?: Date,
): { registry: Registry; folder: SharedFolder; added: boolean };
export function removeFolder(
  registry: Registry,
  id: string,
): { registry: Registry; folder: SharedFolder };
export function renderOverride(registry: Registry): string | null;
export function writeOverride(
  file: string,
  registry: Registry,
): Promise<boolean>;
export function composeUpArgs(options: {
  composeDir: string;
  project?: string;
  overrideFile: string;
  defaultOverride: string;
  overrideExists: boolean;
}): string[];
