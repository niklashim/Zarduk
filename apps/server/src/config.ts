import path from "node:path";
import { z } from "zod";
import type { Project } from "../../../packages/shared/src/types.js";

export function localEndpoint(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    ![
      "localhost",
      "127.0.0.1",
      "[::1]",
      "host.docker.internal",
      "worker",
      "codex",
    ].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(
      "M1 endpoints must be local HTTP origins without credentials, paths or query strings.",
    );
  }
  return url.origin;
}
export function getProjects(): Project[] {
  const projects = z
    .array(
      z
        .object({
          id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
          name: z.string().min(1),
          path: z.string().min(1),
          agentSource: z.string().optional(),
        })
        .strict(),
    )
    .min(1)
    .parse(
      JSON.parse(
        process.env.PROJECTS_JSON ||
          JSON.stringify([
            {
              id: "workspace",
              name: "Workspace",
              path: path.resolve("workspace"),
            },
          ]),
      ),
    );
  if (new Set(projects.map((p) => p.id)).size !== projects.length)
    throw new Error("Duplicate project IDs");
  return projects.map((p) => ({ ...p, path: path.resolve(p.path) }));
}
export const config = {
  executionBackend:
    process.env.EXECUTION_BACKEND === "opencode-v2" ? "opencode-v2" : "native",
  projectRoot: path.resolve(process.env.PROJECTS_ROOT || "workspace"),
  projectSource:
    process.env.PROJECTS_SOURCE || process.env.PROJECTS_ROOT || "workspace",
  legacyGodot: process.env.LEGACY_GODOT === "true",
  host: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 4310),
  dataDir: path.resolve(process.env.DATA_DIR || "data"),
  ollamaUrl: localEndpoint(process.env.OLLAMA_URL || "http://127.0.0.1:11434"),
  ollamaModel: process.env.OLLAMA_MODEL || "qwen3.5:4b",
  opencodeModel: process.env.OPENCODE_MODEL || "qwen3.5:4b",
  routerContext: Number(process.env.ROUTER_CONTEXT || 4096),
  codingContext: Number(process.env.CODING_CONTEXT || 16384),
  codingOutput: Number(process.env.CODING_OUTPUT || 2048),
  // Sent with Zarduk's own Ollama calls. A request's keep_alive replaces the
  // server's, so a short value here would unload the model early.
  ollamaKeepAlive: process.env.OLLAMA_KEEP_ALIVE || "30m",
  bridgeUrl: localEndpoint(
    process.env.HOST_BRIDGE_URL || "http://127.0.0.1:4314",
  ),
  workerTokenDir: process.env.WORKER_TOKEN_DIR,
  workerTokenFile(): string {
    return this.workerTokenDir
      ? path.join(this.workerTokenDir, "token")
      : this.bridgeTokenFile;
  },
  bridgeTokenFile:
    process.env.HOST_BRIDGE_TOKEN_FILE ||
    path.resolve("data/host-bridge/token"),
  workerUrl: localEndpoint(process.env.WORKER_URL || "http://127.0.0.1:4311"),
  taskTimeout: Math.min(
    3600000,
    Math.max(1000, Number(process.env.TASK_TIMEOUT_MS || 600000)),
  ),
  // Single Project Manager / routing / planning generation. Slow hardware
  // needs more; `npm run doctor -- --probe` sizes it from measured speed.
  managerTimeout: Math.min(
    3600000,
    Math.max(30000, Number(process.env.MANAGER_TIMEOUT_MS || 240000)),
  ),
  projects: getProjects(),
};
