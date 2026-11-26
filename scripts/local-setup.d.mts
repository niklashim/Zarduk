export const GiB: number;
export const MIN_CODING_CONTEXT: number;
export interface Hardware {
  platform?: string;
  memoryBytes: number;
  appleSilicon?: boolean;
  gpus?: { name?: string; vendor?: string; vramBytes?: number }[];
}
export interface ModelFacts {
  name: string;
  sizeBytes: number;
  kvBytesPerToken: number;
  trainedContext?: number;
  configuredContext?: number;
  tools: boolean;
  embedding: boolean;
}
export function memoryBudget(hw: Hardware): {
  kind: "unified" | "gpu" | "cpu";
  bytes: number;
};
export function describeModel(
  tag: { name: string; size?: number; capabilities?: string[] },
  show?: {
    model_info?: Record<string, unknown>;
    parameters?: unknown;
    capabilities?: string[];
  },
): ModelFacts;
export function estimateBytes(
  model: ModelFacts,
  context: number,
  kvQuantized?: boolean,
): number;
export function fitContext(
  model: ModelFacts,
  budgetBytes: number,
  opts?: { cap?: number },
): number;
export function contextVariantName(model: string, context: number): string;
export function recommendSetup(input: {
  hardware: Hardware;
  models: ModelFacts[];
  current?: string;
}): {
  budget: { kind: "unified" | "gpu" | "cpu"; bytes: number };
  candidates: (ModelFacts & {
    context: number;
    fits: boolean;
    estimatedBytes: number;
  })[];
  warnings: string[];
  alternative?: string;
  choice?: {
    baseModel: string;
    model: string;
    needsVariant: boolean;
    context: number;
    output: number;
    estimatedBytes: number;
    /** A smaller model for the Project Manager, when both fit together. */
    managerModel?: string;
    combinedBytes?: number;
  };
  env?: Record<string, string>;
  ollamaEnv?: Record<string, string>;
};
export function timeoutsFromSpeed(input: {
  promptTps: number;
  genTps: number;
  context: number;
  output: number;
}): { TASK_TIMEOUT_MS: string; MANAGER_TIMEOUT_MS: string } | undefined;
export function mergeEnv(text: string, updates: Record<string, string>): string;
export function ollamaEnvInstructions(
  platform: string,
  env: Record<string, string>,
): string[];
export function formatBytes(bytes: number): string;
