import { initializeWorkerToken } from "./worker-token.js";
import express from "express";
import { spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  renameSync,
} from "node:fs";
import { randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { freeManagerModel } from "./manager-policy.js";
import { generateManager, ollamaManager } from "./manager-generation.js";
import { ProjectCatalog } from "./project-catalog.js";
import { config } from "./config.js";
import {
  selectSubscriptionModel,
  sessionFailure,
  subscriptionLimit,
  documentationUrls,
  executionRules,
  sessionMessages,
  specialistSessionPrompt,
} from "./opencode-session.js";
import {
  checkpoint,
  commitChanges,
  mergeBranch,
  restoreCheckpoint,
} from "./checkpoints.js";
import { writeGuidance } from "./project-guidance.js";
import { NOTES_REQUEST } from "./project-notes.js";
import { fileOperation, writeFileText } from "./project-docs.js";
import { pinContext, pinnedContext, runtimeModel } from "./context-models.js";
import { fitRoleProfile, reviewedTaskMaxChars } from "./specialist-context.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import {
  canEditFiles,
  mayChangeWorkspace,
} from "../../../packages/shared/src/organization.js";

const token = config.workerTokenDir
  ? initializeWorkerToken(config.workerTokenDir)
  : readFileSync(config.bridgeTokenFile, "utf8").trim();
if (!token) throw new Error("Worker authentication token is empty.");
const root = "/oc-data";
const api = "http://127.0.0.1:4096";
const basic = `Basic ${Buffer.from(`opencode:${token}`).toString("base64")}`;
const freeDefault = "deepseek-v4.1-flash-free";
const denied = [
  ".env*",
  ".git/*",
  ".aws/*",
  ".ssh/*",
  ".kube/*",
  "credentials*",
  "secrets*",
  "AGENTS.md",
  "opencode.json*",
  ".opencode/*",
  "*/.env*",
  "*/.git/*",
  "*/.aws/*",
  "*/.ssh/*",
  "*/.kube/*",
  "*/credentials*",
  "*/secrets*",
  "*.pem",
  "*.key",
  "*/AGENTS.md",
  "*/opencode.json*",
  "*/.opencode/*",
];
async function oc(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<any> {
  const r = await fetch(api + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: basic, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal || AbortSignal.timeout(10000),
  });
  const value = r.status === 204 ? {} : await r.json();
  if (!r.ok)
    throw Object.assign(
      Error(value.message || value.error || `OpenCode HTTP ${r.status}`),
      { status: r.status, detail: value },
    );
  return value;
}
// Saved model choices (names only, no credentials). Read here too, before the
// OpenCode policy is written, so its default and housekeeping models are the
// ones the owner selected rather than the environment defaults. A file from
// an older version is private to the service user; it is read after the
// privilege drop below and made readable on the next save.
try {
  const early = JSON.parse(readFileSync(root + "/manager.json", "utf8"));
  if (early.localModel) config.ollamaModel = early.localModel;
  if (early.specialistModel || early.localModel)
    config.opencodeModel = early.specialistModel || early.localModel;
} catch {
  /* none saved yet, or not readable before the privilege drop */
}
const listTags = () =>
  fetch(config.ollamaUrl + "/api/tags", {
    signal: AbortSignal.timeout(4000),
  })
    .then((r) => r.json())
    .catch(() => ({ models: [] }));
// OpenCode reads the model list once, here, and talks to Ollama over /v1, which
// ignores num_ctx. Pin a context window for every tool-capable model first so
// each one is registered under a name that really gets that context.
// One quick retry if Ollama is slow to answer; boot must stay fast so the
// container passes its health check even when Ollama isn't running at all.
// If we still start with no models, a watcher below restarts the worker once
// Ollama answers, so its models get registered.
let tags = await listTags();
if (!tags.models?.length) {
  await new Promise((r) => setTimeout(r, 2000));
  tags = await listTags();
}
let created = false;
for (const m of (tags.models || []) as {
  name: string;
  capabilities?: string[];
}[]) {
  const toolCapable = m.capabilities
    ? m.capabilities.includes("tools")
    : [config.opencodeModel, config.ollamaModel].includes(m.name);
  if (!toolCapable) continue;
  const pin = await pinContext(m.name);
  if (pin.name !== m.name && !tags.models.some((t: any) => t.name === pin.name))
    created = true;
}
if (created) tags = await listTags();
const registered = new Set<string>(
  (tags.models || []).map((m: { name: string }) => m.name),
);
const policy = {
  update: "disable",
  share: "disabled",
  snapshots: false,
  formatter: false,
  lsp: false,
  model: `ollama/${runtimeModel(config.opencodeModel)}`,
  policies: [
    { action: "provider.use", resource: "*", effect: "deny" },
    ...["ollama", "openai", "opencode"].map((resource) => ({
      action: "provider.use",
      resource,
      effect: "allow",
    })),
    { action: "tool.use", resource: "*", effect: "deny" },
    ...[
      "read",
      "glob",
      "grep",
      "edit",
      "write",
      "patch",
      "apply_patch",
      "shell",
      "webfetch",
      "websearch",
    ].map((resource) => ({
      action: "tool.use",
      resource: resource + ":*",
      effect: "allow",
    })),
    { action: "plugin.use", resource: "*", effect: "deny" },

    { action: "mcp.use", resource: "*", effect: "deny" },
    { action: "skill.use", resource: "*", effect: "deny" },
  ],
  permissions: [{ action: "*", resource: "*", effect: "deny" }],
  agents: {
    build: { steps: 12 },
    // Session housekeeping uses the specialist's model: it is already loaded
    // during a run, so a separate manager model is not swapped in for it.
    title: { model: `ollama/${runtimeModel(config.opencodeModel)}` },
    summary: { model: `ollama/${runtimeModel(config.opencodeModel)}` },
    compaction: { model: `ollama/${runtimeModel(config.opencodeModel)}` },
  },
  providers: {
    ollama: {
      name: "Local Ollama",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: config.ollamaUrl + "/v1", apiKey: "local" },
      models: Object.fromEntries(
        (tags.models || []).map((m: any) => [
          m.name,
          {
            name: m.name,
            capabilities: { tools: true },
            limit: {
              context: pinnedContext(m.name) || config.codingContext,
              output: config.codingOutput,
            },
            body: { reasoning_effort: "none" },
            variants: [
              {
                id: "manager",
                body: {
                  reasoning_effort: "none",
                  max_tokens: 2048,
                  options: { num_ctx: config.routerContext, num_predict: 2048 },
                },
              },
              {
                id: "routing",
                body: {
                  reasoning_effort: "none",
                  max_tokens: 512,
                  options: { num_ctx: 4096, num_predict: 512 },
                },
              },
            ],
          },
        ]),
      ),
    },
  },
};
if (process.getuid?.() === 0) {
  mkdirSync("/etc/opencode", { recursive: true });
  writeFileSync("/etc/opencode/opencode.json", JSON.stringify(policy), {
    mode: 0o644,
  });
  process.setgroups?.([]);
  process.setgid?.(1000);
  process.setuid?.(1000);
}
mkdirSync(root, { recursive: true });
// The private preferences belong to the service user. Read only after dropping
// privileges; root intentionally has no DAC override in this container.
const managerSettings = existsSync(root + "/manager.json")
  ? JSON.parse(readFileSync(root + "/manager.json", "utf8"))
  : {};
try {
  // Readable at the next boot, before the policy is written (see above).
  if (existsSync(root + "/manager.json"))
    chmodSync(root + "/manager.json", 0o644);
} catch {
  /* keeps working from the read above */
}
if (managerSettings.localModel) config.ollamaModel = managerSettings.localModel;
if (managerSettings.specialistModel || managerSettings.localModel)
  config.opencodeModel =
    managerSettings.specialistModel || managerSettings.localModel;
const projects = new ProjectCatalog(
  config.projectRoot,
  config.projects,
  root + "/projects.json",
  config.projectSource,
  {
    // Written by the native host bridge; mounted read-only next to its token.
    registry: path.join(
      path.dirname(config.bridgeTokenFile),
      "shared-folders.json",
    ),
    mountRoot: "/host-projects",
  },
);
await projects.load();
const child = spawn(
  "opencode",
  ["serve", "--hostname", "127.0.0.1", "--port", "4096"],
  {
    env: {
      PATH: process.env.PATH,
      HOME: root,
      XDG_DATA_HOME: root + "/data",
      XDG_CONFIG_HOME: root + "/config",
      XDG_CACHE_HOME: root + "/cache",
      XDG_STATE_HOME: root + "/state",
      OPENCODE_PASSWORD: token,
      OPENCODE_DISABLE_PROJECT_CONFIG: "true",
    },
    stdio: ["ignore", "inherit", "inherit"],
  },
);
child.on("exit", (code) => process.exit(code || 1));
const until = Date.now() + 30000;
while (true) {
  try {
    await oc("/api/info");
    break;
  } catch (e) {
    if (Date.now() > until) throw e;
    await new Promise((r) => setTimeout(r, 300));
  }
}

type Run = {
  sessionId?: string;
  state:
    | "preparing"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted";
  projectId: string;
  cancelled?: boolean;
};
const runs = new Map<string, Run>();
if (existsSync(root + "/runs.json"))
  for (const [id, r] of Object.entries(
    JSON.parse(readFileSync(root + "/runs.json", "utf8")),
  ) as [string, Run][])
    runs.set(id, r);
const save = () => {
  writeFileSync(root + "/runs.tmp", JSON.stringify(Object.fromEntries(runs)), {
    mode: 0o600,
  });
  renameSync(root + "/runs.tmp", root + "/runs.json");
};
const busy = (info: any) =>
  !!info.time?.busy && !(info.time.idle >= info.time.busy);
const stop = async (id: string) => {
  const run = runs.get(id);
  if (!run || !["preparing", "running"].includes(run.state)) return;
  run.cancelled = true;
  save();
  if (run.sessionId) {
    await oc(`/api/session/${run.sessionId}/interrupt`, {});
    await oc(
      `/api/experimental/session/${run.sessionId}/wait`,
      {},
      AbortSignal.timeout(15000),
    );
    const info = (await oc(`/api/session/${run.sessionId}`)).data;
    if (busy(info))
      throw Error("OpenCode stop unconfirmed; executor remains locked");
  }
  run.state = "cancelled";
  save();
};
async function catalog() {
  const [models, integrations] = await Promise.all([
    oc("/api/model"),
    oc("/api/integration"),
  ]);
  const connections =
    integrations.data.find((i: any) => i.id === "openai")?.connections || [];
  const connected =
    connections.some((c: any) => c.method === "oauth" && !c.status) &&
    !connections.some((c: any) => c.method === "key");
  return {
    models: models.data.map((m: any) => ({
      id: m.id,
      providerID: m.providerID,
      name: m.name,
      cost: m.cost,
      enabled: m.enabled,
      status: m.status,
      tools: !!m.capabilities?.tools,
      serviceTier:
        typeof m.body?.service_tier === "string"
          ? m.body.service_tier
          : undefined,
    })),
    connected,
  };
}
// Manager calls come in bursts (route, plan, review); one catalog read serves
// a few seconds of them. Sign-in and run paths always read it fresh.
let recentCatalog:
  { at: number; value: ReturnType<typeof catalog> } | undefined;
function managerCatalog() {
  if (recentCatalog && Date.now() - recentCatalog.at < 5000)
    return recentCatalog.value;
  const value = catalog();
  recentCatalog = { at: Date.now(), value };
  value.catch(() => {
    if (recentCatalog?.value === value) recentCatalog = undefined;
  });
  return value;
}
const isFree = freeManagerModel;
let cooldown = { until: 0, error: "" };
let managerModel = managerSettings.model || freeDefault;
let managerLocalFallback = managerSettings.localFallback === true;
for (const file of [
  root + "/free-cooldown.json",
  "/bridge/opencode-free-cooldown.json",
])
  if (existsSync(file)) {
    try {
      const c = JSON.parse(readFileSync(file, "utf8"));
      if (c.until > cooldown.until) cooldown = c;
    } catch {}
  }
// A model pulled or selected after boot gets its pinned variant now, but
// OpenCode only learns about it on restart. Under Docker the container restarts
// automatically, so exit once no run or manager call is in flight.
let restartReason: string | undefined;
let managerCalls = 0;
function scheduleRestart(reason: string) {
  if (restartReason) return;
  restartReason = reason;
  if (!config.workerTokenDir) {
    console.warn(`${reason}. Restart the OpenCode worker to register it.`);
    return;
  }
  console.log(`${reason}. Restarting the OpenCode worker once idle.`);
  const timer = setInterval(() => {
    const busy =
      managerCalls > 0 ||
      [...runs.values()].some((run) =>
        ["preparing", "running"].includes(run.state),
      );
    if (busy) return;
    clearInterval(timer);
    process.exit(0);
  }, 2000);
}
/** Pin `model` and report whether OpenCode can already use the result. */
async function ensureRegistered(model: string) {
  const pin = await pinContext(model);
  if (registered.has(pin.name)) return pin.name;
  scheduleRestart(`Prepared ${pin.name} for ${model}`);
  return undefined;
}
if (!registered.size) {
  const watch = setInterval(async () => {
    const now = await listTags();
    if (!now.models?.length) return;
    clearInterval(watch);
    scheduleRestart("Ollama is reachable now; registering its models");
  }, 20000);
  watch.unref();
}
const app = express();
app.get("/health", (_q, r) =>
  r.json({
    status: "online",
    version: "OpenCode 2.3.0",
    model: config.opencodeModel,
    backend: "opencode-v2",
    ...(restartReason ? { restartPending: restartReason } : {}),
  }),
);
app.use((q, r, next) => {
  const received = Buffer.from(
      (q.headers.authorization || "").replace(/^Bearer /, ""),
    ),
    expected = Buffer.from(token);
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    r.status(401).json({ error: "Authentication required" });
    return;
  }
  next();
});
app.use(express.json({ limit: "2mb" }));
// Undo one finished task's file changes from its pre-run checkpoint.
app.post("/checkpoints/restore", async (q, r) => {
  const input = z
    .object({
      projectId: z.string().min(1).max(80),
      ref: z.string().max(200),
      changes: z
        .array(
          z
            .object({
              path: z.string().min(1).max(1000),
              kind: z.enum(["added", "modified", "deleted"]),
            })
            .strict(),
        )
        .min(1)
        .max(5000),
    })
    .strict()
    .parse(q.body);
  if (
    [...runs.values()].some(
      (run) =>
        run.projectId === input.projectId &&
        ["preparing", "running"].includes(run.state),
    )
  )
    throw Object.assign(
      Error("A run is active in this project; revert after it stops"),
      { status: 409 },
    );
  const project =
    config.projects.find((p) => p.id === input.projectId) ||
    (() => {
      throw Object.assign(Error("Unknown project"), { status: 404 });
    })();
  r.json(await restoreCheckpoint(project, input.ref, input.changes));
});
// Commit a finished task's file changes. Studio's project mount is read-only,
// so the commit is made here, limited to the paths the task changed.
app.post("/projects/commit", async (q, r) => {
  const input = z
    .object({
      projectId: z.string().min(1).max(80),
      paths: z.array(z.string().min(1).max(1000)).min(1).max(5000),
      message: z.string().min(1).max(4000),
      author: z.string().min(1).max(120),
      check: z.string().max(300).optional(),
      branch: z.string().max(120).optional(),
    })
    .strict()
    .parse(q.body);
  if (
    [...runs.values()].some(
      (run) =>
        run.projectId === input.projectId &&
        ["preparing", "running"].includes(run.state),
    )
  )
    throw Object.assign(
      Error("A run is active in this project; commit after it stops"),
      { status: 409 },
    );
  const project =
    config.projects.find((p) => p.id === input.projectId) ||
    (() => {
      throw Object.assign(Error("Unknown project"), { status: 404 });
    })();
  r.json(
    await commitChanges(project, input.paths, {
      message: redactSecrets(input.message),
      author: input.author,
      check: input.check,
      branch: input.branch,
    }),
  );
});
// Owner signed off an epic: merge its branch into the one it started from.
app.post("/projects/merge", async (q, r) => {
  const input = z
    .object({
      projectId: z.string().min(1).max(80),
      branch: z.string().min(1).max(120),
      base: z.string().min(1).max(120),
      message: z.string().min(1).max(400),
    })
    .strict()
    .parse(q.body);
  if (
    [...runs.values()].some(
      (run) =>
        run.projectId === input.projectId &&
        ["preparing", "running"].includes(run.state),
    )
  )
    throw Object.assign(
      Error("A run is active in this project; merge after it stops"),
      { status: 409 },
    );
  const project =
    config.projects.find((p) => p.id === input.projectId) ||
    (() => {
      throw Object.assign(Error("Unknown project"), { status: 404 });
    })();
  r.json(await mergeBranch(project, input));
});
app.get("/projects", (_q, r) => r.json(config.projects));
app.post("/projects/browse", async (q, r) => {
  const { relativePath } = z
    .object({ relativePath: z.string().max(2000).default("") })
    .strict()
    .parse(q.body);
  r.json(await projects.browse(relativePath));
});
// Owner edits of the project's shared agent guidance (AGENTS.md). Studio's
// project mount is read-only, so writes go through the worker.
app.post("/projects/guidance", async (q, r) => {
  const input = z
    .object({
      projectId: z.string().min(1).max(80),
      markdown: z.string().max(200000),
      expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict()
    .parse(q.body);
  const project =
    config.projects.find((p) => p.id === input.projectId) ||
    (() => {
      throw Object.assign(Error("Unknown project"), { status: 404 });
    })();
  r.json(await writeGuidance(project, input.markdown, input.expectedDigest));
});
// Owner edits from the Files page.
app.post("/projects/file", async (q, r) => {
  const input = z
    .object({
      projectId: z.string().min(1).max(80),
      path: z.string().min(1).max(1000),
      text: z.string().max(1100000),
      expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict()
    .parse(q.body);
  if (
    [...runs.values()].some(
      (run) =>
        run.projectId === input.projectId &&
        ["preparing", "running"].includes(run.state),
    )
  )
    throw Object.assign(
      Error("An agent is working in this project; save after it stops"),
      { status: 409 },
    );
  const project =
    config.projects.find((p) => p.id === input.projectId) ||
    (() => {
      throw Object.assign(Error("Unknown project"), { status: 404 });
    })();
  r.json(
    await writeFileText(project, input.path, input.text, input.expectedDigest),
  );
});
app.post("/projects/file-op", async (q, r) => {
  const input = z
    .object({
      projectId: z.string().min(1).max(80),
      op: z.enum(["create", "rename", "delete"]),
      path: z.string().min(1).max(1000),
      to: z.string().min(1).max(1000).optional(),
    })
    .strict()
    .refine((v) => v.op !== "rename" || !!v.to)
    .parse(q.body);
  if (
    [...runs.values()].some(
      (run) =>
        run.projectId === input.projectId &&
        ["preparing", "running"].includes(run.state),
    )
  )
    throw Object.assign(
      Error("An agent is working in this project; try again after it stops"),
      { status: 409 },
    );
  const project =
    config.projects.find((p) => p.id === input.projectId) ||
    (() => {
      throw Object.assign(Error("Unknown project"), { status: 404 });
    })();
  r.json(
    await fileOperation(
      project,
      input.op === "rename"
        ? { op: "rename", path: input.path, to: input.to! }
        : { op: input.op, path: input.path },
    ),
  );
});
app.get("/projects/shared", async (_q, r) =>
  r.json(await projects.sharedFolders()),
);
app.post("/projects/register", async (q, r) => {
  const input = z
    .union([
      z.object({ relativePath: z.string().max(2000) }).strict(),
      z.object({ sharedPath: z.string().max(400) }).strict(),
    ])
    .parse(q.body);
  r.json(
    "sharedPath" in input
      ? await projects.registerShared(input.sharedPath)
      : await projects.register(input.relativePath),
  );
});
app.post("/projects/archive", async (q, r) => {
  const { id } = z.object({ id: z.string() }).strict().parse(q.body);
  if (
    [...runs.values()].some(
      (run) =>
        run.projectId === id && ["running", "preparing"].includes(run.state),
    )
  )
    throw Object.assign(Error("Project has an active execution"), {
      status: 409,
    });
  r.json(await projects.archive(id));
});
app.get("/connections", async (_q, r) => {
  const c = await catalog();
  r.json({
    ...c,
    freeModels: c.models.filter(isFree),
    subscriptionModel: (() => {
      try {
        return `openai/${selectSubscriptionModel(c.models).id}`;
      } catch {
        return null;
      }
    })(),
    managerCooldown: cooldown,
    managerModel,
    managerLocalFallback,
    managerLocalModel: config.ollamaModel,
    version: "2.3.0",
  });
});
app.post("/auth/start", async (_q, r) => {
  const v = await oc("/api/integration/openai/connect/oauth", {
    methodID: "chatgpt-headless",
    label: "Zarduk ChatGPT subscription",
  });
  r.json(v.data);
});
app.get("/auth/:id", async (q, r) =>
  r.json(
    (
      await oc(
        `/api/integration/openai/connect/oauth/${encodeURIComponent(q.params.id)}`,
      )
    ).data,
  ),
);
app.post("/manager/settings", async (q, r) => {
  const input = z
    .object({
      model: z.string().max(160).optional(),
      localFallback: z.boolean().optional(),
      localModel: z.string().min(1).max(160).optional(),
      /** Default model for specialists; omitted = same as localModel. */
      specialistModel: z.string().min(1).max(160).optional(),
    })
    .strict()
    .refine(
      (v) =>
        v.model !== undefined ||
        v.localFallback !== undefined ||
        v.localModel !== undefined ||
        v.specialistModel !== undefined,
    )
    .parse(q.body);
  if (input.model !== undefined) {
    const c = await catalog();
    if (
      input.model !== "local" &&
      !c.models.some((m: any) => m.id === input.model && isFree(m))
    )
      throw Object.assign(
        Error("Manager must use a discovered free model or local Ollama"),
        { status: 400 },
      );
  }
  if (input.localModel !== undefined) {
    const tags = await fetch(config.ollamaUrl + "/api/tags", {
      signal: AbortSignal.timeout(5000),
    });
    if (
      !tags.ok ||
      !(await tags.json()).models?.some((m: any) => m.name === input.localModel)
    )
      throw Object.assign(
        Error("Select an installed Ollama model; nothing was downloaded"),
        { status: 409 },
      );
  }
  if (input.model !== undefined) managerModel = input.model;
  if (input.localFallback !== undefined)
    managerLocalFallback = input.localFallback;
  if (input.localModel !== undefined) {
    config.ollamaModel = input.localModel;
    await ensureRegistered(input.localModel);
  }
  const specialist = input.specialistModel ?? input.localModel;
  if (specialist !== undefined) {
    config.opencodeModel = specialist;
    await ensureRegistered(specialist);
  }
  writeFileSync(
    root + "/manager.json",
    JSON.stringify({
      model: managerModel,
      localFallback: managerLocalFallback,
      localModel: config.ollamaModel,
      specialistModel: config.opencodeModel,
    }),
    { mode: 0o644 },
  );
  chmodSync(root + "/manager.json", 0o644);
  r.json({ model: managerModel, localFallback: managerLocalFallback });
});
app.post("/manager", async (q, r) => {
  managerCalls++;
  r.once("close", () => managerCalls--);
  const input = z
    .object({
      prompt: z.string().min(1).max(400000),
      model: z.string().optional(),
      localModel: z.string().optional(),
      longResponse: z.boolean().optional(),
      /** Reply as NDJSON chunks; local generations arrive as they are made. */
      stream: z.boolean().optional(),
      approvedManagerModel: z.string().max(160).optional(),
      /** Owner setting: continue on the local model at a Cloud usage limit. */
      allowLocalFallback: z.boolean().optional(),
      format: z.record(z.string(), z.unknown()).optional(),
      messages: z
        .array(
          z
            .object({
              role: z.enum(["system", "user", "assistant"]),
              content: z.string().max(400000),
            })
            .strict(),
        )
        .max(100)
        .optional(),
    })
    .strict()
    .parse(q.body);
  const controller = new AbortController();
  const stop = () => {
    if (!r.writableEnded) controller.abort();
  };
  r.once("close", stop);
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(config.managerTimeout),
  ]);
  // Streamed replies use the chunk shape of Ollama's /api/chat, so Studio reads
  // them with the same reader. Headers go out with the first text.
  let streamed = "";
  const line = (value: unknown) => {
    if (!r.headersSent) {
      r.setHeader("Content-Type", "application/x-ndjson");
      r.flushHeaders();
    }
    if (!r.destroyed) r.write(JSON.stringify(value) + "\n");
  };
  const onText = input.stream
    ? (delta: string) => {
        streamed += delta;
        line({ message: { content: delta } });
      }
    : undefined;
  const reply = (result: {
    text: string;
    model: string;
    inference: string;
    fallback?: string;
    usage?: { inputTokens?: number; outputTokens?: number };
  }) => {
    if (!input.stream) {
      r.json(result);
      return;
    }
    if (!streamed && !result.text?.trim())
      throw Error(
        "OpenCode manager returned no final text; no task was launched",
      );
    // A hosted reply (or a local one that produced no chunks) goes out whole.
    if (!streamed && result.text) line({ message: { content: result.text } });
    line({
      done: true,
      done_reason: "stop",
      model: result.model,
      managerInference: result.inference,
      managerFallback: result.fallback,
      prompt_eval_count: result.usage?.inputTokens,
      eval_count: result.usage?.outputTokens,
    });
    r.end();
  };
  try {
    const c = await managerCatalog();
    const messages = input.messages?.map((m) => ({
      ...m,
      content: redactSecrets(m.content),
    }));
    const prompt = redactSecrets(
      (messages?.length ? JSON.stringify(messages) + "\n" : "") + input.prompt,
    );
    if (input.approvedManagerModel) {
      if (!c.connected)
        throw Object.assign(Error("OpenCode subscription is disconnected"), {
          status: 409,
        });
      const model = selectSubscriptionModel(
        c.models,
        input.approvedManagerModel,
      );
      try {
        const response = await oc(
          "/api/experimental/generate/text",
          { model: { providerID: model.providerID, id: model.id }, prompt },
          signal,
        );
        reply({
          text: response.data.text,
          model: input.approvedManagerModel,
          inference: "cloud",
        });
      } catch (error) {
        if (signal.aborted || !subscriptionLimit(error)) throw error;
        if (!input.allowLocalFallback)
          throw Object.assign(
            Error(
              "Cloud usage limit reached. The Project Manager did not switch to the local model. Switch the header to Local, or turn on “Continue on the local model when Cloud runs out” in Settings & Connectors.",
            ),
            { status: 429 },
          );
        const localModel = input.localModel || config.ollamaModel;
        const local = await ollamaManager({
          url: config.ollamaUrl,
          model: localModel,
          prompt,
          messages,
          longResponse: input.longResponse,
          format: input.format,
          signal,
          context: config.routerContext,
          onText,
        });
        reply({
          ...local,
          model: "ollama/" + localModel,
          inference: "local",
          fallback:
            "Cloud usage limit reached. Used Local (" + localModel + ").",
        });
      }
      return;
    }
    const result = await generateManager({
      models: c.models,
      selected: input.model || managerModel,
      localModel: input.localModel || config.ollamaModel,
      localFallback: managerLocalFallback,
      cooldown,
      hosted: async (id) =>
        (
          await oc(
            "/api/experimental/generate/text",
            { model: { providerID: "opencode", id }, prompt },
            AbortSignal.any([signal, AbortSignal.timeout(45000)]),
          )
        ).data.text,
      local: (model) =>
        ollamaManager({
          url: config.ollamaUrl,
          model,
          prompt,
          messages,
          longResponse: input.longResponse,
          format: input.format,
          signal,
          context: config.routerContext,
          onText,
        }),
      saveCooldown: (value) => {
        cooldown = value;
        writeFileSync(root + "/free-cooldown.json", JSON.stringify(value), {
          mode: 0o600,
        });
      },
    });
    reply(result);
  } catch (error) {
    // Once chunks are out the status is sent; report the failure in-stream.
    if (!r.headersSent) throw error;
    line({ error: redactSecrets((error as Error).message) });
    r.end();
  } finally {
    r.off("close", stop);
  }
});
app.post("/reset", async (_q, r) => {
  for (const [id, run] of runs)
    if (["preparing", "running"].includes(run.state)) {
      await stop(id);
      run.state = "interrupted";
    }
  save();
  r.json({ stopped: true });
});
app.delete("/runs/:id", async (q, r) => {
  await stop(q.params.id);
  r.json({ stopped: true });
});
app.post("/runs", async (q, r) => {
  const input = z
    .object({
      id: z.string().uuid(),
      projectId: z.string(),
      prompt: z.string().max(reviewedTaskMaxChars),
      agentId: z.string().optional(),
      model: z.string().optional(),
      provider: z.enum(["local", "cloud"]).default("local"),
      approveCloudExecution: z.boolean().default(false),
      projectNotes: z.boolean().default(false),
      checkpoint: z.boolean().default(false),
      projectAgentId: z.string().optional(),
      assignment: z
        .object({
          readOnly: z.boolean(),
          instructions: z.string().max(200000),
          permissions: z
            .object({
              projectIds: z.array(z.string()),
              workspace: z.enum(["read", "edit"]),
              tools: z.enum(["restricted", "project"]).optional(),
            })
            .passthrough(),
        })
        .passthrough(),
    })
    .strict()
    .parse(q.body);
  if (runs.has(input.id))
    throw Object.assign(
      Error("Run already submitted; automatic replay denied"),
      { status: 409 },
    );
  if (
    [...runs.values()].some((run) =>
      ["preparing", "running"].includes(run.state),
    )
  )
    throw Object.assign(Error("Shared OpenCode executor busy"), {
      status: 409,
    });
  const project = config.projects.find((p) => p.id === input.projectId);
  if (!project || !input.assignment.permissions.projectIds.includes(project.id))
    throw Object.assign(Error("Workspace not authorized"), { status: 403 });
  // Writable runs: edit permission, or shell ("read + run commands"). Both can
  // change files, so both need checkpoint consent.
  if (
    !input.assignment.readOnly &&
    (!input.checkpoint || !mayChangeWorkspace(input.assignment.permissions))
  )
    throw Object.assign(
      Error(
        "Editing requires explicit workspace permission and checkpoint consent",
      ),
      { status: 403 },
    );
  if (
    input.assignment.permissions.tools === "project" &&
    input.assignment.readOnly
  )
    throw Object.assign(
      Error("Project tools require a reviewed writable assignment"),
      { status: 403 },
    );
  if (input.provider === "cloud" && !input.approveCloudExecution)
    throw Object.assign(Error("Explicit cloud execution approval required"), {
      status: 403,
    });
  const run: Run = { state: "preparing", projectId: project.id };
  runs.set(input.id, run);
  save();
  let c;
  try {
    c = await catalog();
  } catch (e) {
    run.state = "failed";
    save();
    throw e;
  }
  let model: any;
  if (input.provider === "cloud") {
    if (!c.connected) {
      run.state = "failed";
      save();
      throw Object.assign(
        Error("Connect your ChatGPT subscription in OpenCode first"),
        { status: 409 },
      );
    }
    try {
      model = selectSubscriptionModel(c.models, input.model);
    } catch (e) {
      run.state = "failed";
      save();
      throw e;
    }
  } else {
    const requested = input.model || config.opencodeModel;
    const runtime = await ensureRegistered(requested);
    model =
      runtime &&
      c.models.find(
        (m: any) => m.providerID === "ollama" && m.id === runtime && m.enabled,
      );
    if (!runtime) {
      run.state = "failed";
      save();
      throw Object.assign(
        Error(
          `Zarduk just prepared '${requested}' with a ${config.codingContext.toLocaleString("en-US")}-token context window. The OpenCode worker restarts automatically to register it; approve the task again in about a minute.`,
        ),
        { status: 409 },
      );
    }
  }
  if (!model) {
    run.state = "failed";
    save();
    throw Object.assign(
      Error(
        input.provider === "cloud"
          ? "Selected model unavailable; no provider fallback attempted"
          : `Ollama model '${input.model || config.opencodeModel}' is not registered with OpenCode; no provider fallback attempted. OpenCode loads the Ollama model list when the worker starts, so run "docker compose restart worker" after pulling or creating a model.`,
      ),
      { status: 409 },
    );
  }
  r.setHeader("Content-Type", "application/x-ndjson");
  r.flushHeaders();
  r.on("close", () => {
    if (!r.writableEnded && ["preparing", "running"].includes(run.state))
      void stop(input.id).catch(() => {
        /* journal remains locked until confirmed recovery */
      });
  });
  let bytes = 0;
  const emit = (v: unknown) => {
    const line = JSON.stringify(v) + "\n";
    bytes += line.length;
    if (bytes > 1024 * 1024 && (v as any).type === "output")
      throw Error("OpenCode output exceeded 1 MiB");
    if (!r.destroyed) r.write(line);
  };
  try {
    const saved = input.checkpoint
      ? await checkpoint(project, true)
      : undefined;
    const publicUrls = documentationUrls(input.prompt);
    const rules = executionRules(
      input.assignment.readOnly,
      input.assignment.permissions.tools,
      denied,
      publicUrls,
      canEditFiles(input.assignment.permissions),
    );
    const session = (
      await oc("/api/session", {
        title: input.prompt.split("\n")[0].slice(0, 100),
        model: { providerID: model.providerID, id: model.id },
        agent: "build",
        location: { directory: project.path },
        permissions: rules,
        metadata: { zardukTaskId: input.id },
      })
    ).data;
    run.sessionId = session.id;
    save();
    if (run.cancelled) {
      emit({ type: "exit", code: null });
      r.end();
      return;
    }
    let promptLimited = false;
    try {
      await oc(`/api/session/${session.id}/prompt`, {
        text:
          specialistSessionPrompt(
            project.path,
            model.providerID === "ollama"
              ? {
                  ...input,
                  assignment: {
                    ...input.assignment,
                    instructions: fitRoleProfile(
                      input.assignment.instructions,
                      pinnedContext(model.id) || config.codingContext,
                    ),
                  },
                }
              : input,
            publicUrls,
          ) + (input.projectNotes ? NOTES_REQUEST : ""),
      });
    } catch (error) {
      if (model.providerID !== "openai" || !subscriptionLimit(error))
        throw error;
      promptLimited = true;
    }
    run.state = "running";
    save();
    emit({
      type: "started",
      sessionID: session.id,
      checkpointRef: saved?.ref,
      pid: null,
    });
    emit({
      type: "output",
      stream: "stdout",
      text: JSON.stringify({ type: "session", sessionID: session.id }) + "\n",
    });
    const deadline = Date.now() + config.taskTimeout,
      seen = new Map<string, string>(),
      // Text still being written: last value observed, not yet emitted.
      growing = new Map<string, string>();
    let info: any;
    let usedTools = false;
    let limited = promptLimited;
    // Denied tool calls (e.g. trying to read .env). The agent usually carries
    // on; only a run that doesn't succeed is failed because of them.
    const permissionDenials = new Set<string>();
    let providerFailure: string | undefined;
    while (true) {
      info = (await oc(`/api/session/${session.id}`)).data;
      const { messages, truncated } = await sessionMessages((query) =>
        oc(`/api/session/${session.id}/message?${query}`),
      );
      // A truncated transcript cannot prove that the run used no tools.
      if (truncated) usedTools = true;
      providerFailure = sessionFailure(messages, info) || providerFailure;
      limited ||=
        subscriptionLimit(info.error) ||
        messages.some((m: any) => subscriptionLimit(m.error));
      const working = busy(info);
      const last = messages[messages.length - 1];
      for (const m of messages.filter((m: any) => m.type === "assistant"))
        for (const [i, part] of (m.content || []).entries()) {
          if (
            part.type === "tool" &&
            part.state?.error?.type === "permission.rejected"
          )
            permissionDenials.add(part.state.error.message);
          if (part.type === "tool") usedTools = true;
          const key = `${m.id}/${i}`,
            value =
              part.type === "text"
                ? part.text
                : part.type === "tool"
                  ? `${part.name}: ${part.state.type || part.state.status || JSON.stringify(part.state).slice(0, 1000)}`
                  : "";
          if (value && seen.get(key) !== value) {
            // The newest text part is re-read on every poll while the model
            // writes it. Emitting each read would send the whole text again
            // (and count it against the output limit), so wait until it
            // stops changing, something follows it, or the session is idle.
            if (
              working &&
              part.type === "text" &&
              m === last &&
              i === m.content.length - 1 &&
              growing.get(key) !== value
            ) {
              growing.set(key, value);
              continue;
            }
            growing.delete(key);
            seen.set(key, value);
            emit({
              type: "output",
              stream: "stdout",
              text:
                JSON.stringify({
                  type: "text",
                  sessionID: session.id,
                  part: { text: redactSecrets(value), type: part.type, key },
                }) + "\n",
            });
          }
        }
      if (!busy(info) && (info.outcome || promptLimited)) break;
      if (Date.now() > deadline) throw Error("OpenCode task timeout");
      if (run.cancelled) await oc(`/api/session/${session.id}/interrupt`, {});
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    if (permissionDenials.size && !run.cancelled) {
      const denied = [...permissionDenials].join("; ");
      if (info.outcome !== "succeeded") throw Error(denied);
      emit({
        type: "output",
        stream: "stdout",
        text:
          JSON.stringify({
            type: "text",
            sessionID: session.id,
            part: {
              text: `Note: blocked by this agent's permissions, and the agent continued without it: ${redactSecrets(denied)}`,
              type: "text",
              key: "zarduk-permission-note",
            },
          }) + "\n",
      });
    }
    if (
      info.outcome !== "succeeded" &&
      !run.cancelled &&
      model.providerID === "openai" &&
      (limited || subscriptionLimit({ message: providerFailure }))
    ) {
      // The session is confirmed idle. Only a run that issued no tool calls can be restarted.
      run.state = "failed";
      save();
      emit({ type: "cloud_limit", retryLocal: !usedTools });
      emit({ type: "exit", code: 1, source: "opencode-session" });
      r.end();
      return;
    }
    if (info.outcome !== "succeeded" && !run.cancelled)
      throw Error(
        providerFailure ||
          `OpenCode session ${info.outcome || "did not complete"}`,
      );
    run.state = run.cancelled ? "cancelled" : "completed";
    save();
    if (!run.cancelled)
      emit({
        type: "output",
        stream: "stdout",
        text:
          JSON.stringify({
            type: "step_finish",
            part: { reason: "stop", tokens: info.tokens },
          }) + "\n",
      });
    emit({
      type: "exit",
      code: run.cancelled ? null : 0,
      source: "opencode-session",
    });
    r.end();
  } catch (e) {
    let confirmed = true;
    try {
      await stop(input.id);
    } catch {
      confirmed = false;
    }
    run.state = confirmed ? "failed" : "running";
    save();
    emit({
      type: "worker_error",
      stopUnconfirmed: !confirmed,
      message:
        redactSecrets((e as Error).message) +
        (confirmed ? "" : "; stop unconfirmed, executor locked until recovery"),
    });
    emit({ type: "exit", code: 1, source: "opencode-session" });
    r.end();
  }
});
app.use(
  (
    e: any,
    _q: express.Request,
    r: express.Response,
    _next: express.NextFunction,
  ) => {
    if (!r.headersSent)
      r.status(e instanceof z.ZodError ? 400 : e.status || 500).json({
        error: redactSecrets(e.message),
      });
  },
);
const server = app.listen(4311, "0.0.0.0", () =>
  console.log(
    "Zarduk OpenCode gateway ready; subscription tasks require approval.",
  ),
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, async () => {
    for (const [id, run] of runs)
      if (["preparing", "running"].includes(run.state))
        await stop(id).catch(() => {});
    child.kill("SIGTERM");
    server.close(() => process.exit(0));
  });
