import { spawn, type ChildProcess } from "node:child_process";

// Dedicated process group: cancellation covers the CLI and its private server/tools.
export function startProcess(
  executable: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) {
  return spawn(executable, args, {
    ...options,
    detached: process.platform !== "win32",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
export async function stopProcess(
  child: ChildProcess,
  graceMs = 1500,
): Promise<void> {
  if (!child.pid) return;
  const pid = child.pid;
  const send = (signal: NodeJS.Signals) => {
    try {
      process.kill(process.platform === "win32" ? pid : -pid, signal);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    }
  };
  const exists = () => {
    try {
      process.kill(process.platform === "win32" ? pid : -pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  send("SIGTERM");
  const deadline = Date.now() + graceMs;
  while (exists() && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 30));
  if (exists()) {
    send("SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
