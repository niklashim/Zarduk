export function codexStatus(
  run?: (
    file: string,
    args: string[],
    options: { timeout: number; maxBuffer: number },
  ) => Promise<{ stdout: string; stderr?: string }>,
): Promise<{
  version: string | null;
  authentication: {
    status: string;
    method?: string;
    checkedAt: string;
    error?: string;
  };
  mode: string;
  executionVerified: boolean;
}>;
