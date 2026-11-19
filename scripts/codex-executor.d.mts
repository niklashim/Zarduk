import { spawn } from "node:child_process";
export class CodexExecutor {
  constructor(root: string, launch?: typeof spawn, timeout?: number);
  init(): Promise<void>;
  start(input: unknown): Promise<any>;
  view(id: string): any;
  cancel(id: string): Promise<any>;
  reset(): Promise<any>;
}
