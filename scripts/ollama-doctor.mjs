// Host-side local model check: scans hardware, inspects Ollama, and suggests a
// model + context window that fits comfortably. Dependency-free on purpose so
// it runs before `npm install` (Docker installs app dependencies itself).
//
//   npm run doctor                 # scan and recommend
//   npm run doctor -- --probe      # also measure speed and size the timeouts
//   npm run doctor -- --apply      # create the context variant and update .env
//   npm run doctor -- --model qwen3.5:4b --context 16384 --json
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MIN_CODING_CONTEXT,
  contextVariantName,
  describeModel,
  formatBytes,
  memoryBudget,
  mergeEnv,
  ollamaEnvInstructions,
  recommendSetup,
  timeoutsFromSpeed,
} from "./local-setup.mjs";

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (flag("help")) {
  console.log(
    readFileHeader(await readFile(fileURLToPath(import.meta.url), "utf8")),
  );
  process.exit(0);
}
const json = flag("json");
const apply = flag("apply");
const probe = flag("probe") || apply;
const log = (...lines) => {
  if (!json) for (const line of lines) console.log(line);
};

// Studio's .env points containers at host.docker.internal; on the host itself
// the same Ollama is on loopback.
const ollamaUrl = (() => {
  const raw = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
  const url = new URL(raw);
  if (url.hostname === "host.docker.internal") url.hostname = "127.0.0.1";
  return url.origin;
})();

async function run(cmd, cmdArgs) {
  try {
    return (await exec(cmd, cmdArgs, { timeout: 8000 })).stdout.trim();
  } catch {
    return "";
  }
}

async function detectHardware() {
  const platform = process.platform;
  const hw = {
    platform,
    arch: os.arch(),
    cpu: os.cpus()[0]?.model?.trim() || "unknown CPU",
    cores: os.cpus().length,
    memoryBytes: os.totalmem(),
    appleSilicon: false,
    gpus: [],
  };
  if (platform === "darwin") {
    hw.cpu =
      (await run("sysctl", ["-n", "machdep.cpu.brand_string"])) || hw.cpu;
    hw.appleSilicon = hw.arch === "arm64";
    if (hw.appleSilicon)
      hw.gpus.push({ name: `${hw.cpu} GPU (unified memory)`, vendor: "apple" });
  }
  const nvidia = await run("nvidia-smi", [
    "--query-gpu=name,memory.total",
    "--format=csv,noheader,nounits",
  ]);
  for (const line of nvidia.split("\n").filter(Boolean)) {
    const [name, mib] = line.split(",").map((s) => s.trim());
    hw.gpus.push({
      name,
      vendor: "nvidia",
      vramBytes: Number(mib) * 1024 ** 2,
    });
  }
  if (platform === "linux" && !nvidia) {
    // AMD (amdgpu) exposes VRAM size in sysfs; no ROCm tools needed.
    for (const card of await readdir("/sys/class/drm").catch(() => [])) {
      if (!/^card\d+$/.test(card)) continue;
      const bytes = Number(
        await readFile(
          `/sys/class/drm/${card}/device/mem_info_vram_total`,
          "utf8",
        ).catch(() => 0),
      );
      if (bytes > 1024 ** 3)
        hw.gpus.push({
          name: `AMD GPU (${card})`,
          vendor: "amd",
          vramBytes: bytes,
        });
    }
  }
  if (platform === "win32" && !nvidia) {
    const names = await run("powershell", [
      "-NoProfile",
      "-Command",
      "(Get-CimInstance Win32_VideoController).Name",
    ]);
    // AdapterRAM is capped at 4 GB by WMI, so only the names are trustworthy.
    for (const name of names.split(/\r?\n/).filter(Boolean))
      hw.gpus.push({ name, vendor: "unknown" });
  }
  const dockerMem = Number(
    await run("docker", ["info", "--format", "{{.MemTotal}}"]),
  );
  if (dockerMem > 0) hw.dockerMemoryBytes = dockerMem;
  return hw;
}

async function ollama(pathname, body, timeoutMs = 10000) {
  const response = await fetch(ollamaUrl + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error)
    throw Error(data.error || `Ollama ${pathname}: HTTP ${response.status}`);
  return data;
}

async function currentModel() {
  if (option("model")) return { model: option("model"), source: "--model" };
  // A running Studio knows the model picked in the header.
  try {
    const port = process.env.STUDIO_PORT || 4310;
    const r = await fetch(`http://127.0.0.1:${port}/api/settings`, {
      signal: AbortSignal.timeout(1500),
    });
    if (r.ok) {
      const s = await r.json();
      if (s.opencodeModel) return { model: s.opencodeModel, source: "Studio" };
    }
  } catch {
    /* Studio not running */
  }
  const env = process.env.OPENCODE_MODEL || process.env.OLLAMA_MODEL;
  return { model: env || "qwen3.5:4b", source: env ? ".env" : "default" };
}

async function measure(model, context) {
  // ~3K tokens of code-like text, close to what one OpenCode step re-reads.
  const filler = Array.from(
    { length: 120 },
    (_, i) =>
      `function step${i}(input) { const value = input.items[${i}] ?? 0; return value * ${i} + input.offset; }`,
  ).join("\n");
  const started = Date.now();
  const result = await ollama(
    "/api/chat",
    {
      model,
      stream: false,
      think: false,
      keep_alive: "5m",
      messages: [
        {
          role: "user",
          content: `${filler}\n\nDescribe what these functions have in common in two sentences.`,
        },
      ],
      options: { num_ctx: context, num_predict: 128, temperature: 0 },
    },
    15 * 60000,
  );
  const ps = await ollama("/api/ps").catch(() => ({ models: [] }));
  const loaded = ps.models?.find(
    (m) => m.name === model || m.name === `${model}:latest`,
  );
  return {
    wallMs: Date.now() - started,
    loadMs: Math.round((result.load_duration || 0) / 1e6),
    promptTps: result.prompt_eval_duration
      ? result.prompt_eval_count / (result.prompt_eval_duration / 1e9)
      : 0,
    genTps: result.eval_duration
      ? result.eval_count / (result.eval_duration / 1e9)
      : 0,
    loadedContext: loaded?.context_length,
    gpuPercent:
      loaded?.size > 0
        ? Math.round((100 * (loaded.size_vram || 0)) / loaded.size)
        : undefined,
  };
}

function readFileHeader(source) {
  const lines = source.split("\n");
  const end = lines.findIndex((l) => !l.startsWith("//"));
  return lines
    .slice(0, end)
    .map((l) => l.replace(/^\/\/ ?/, ""))
    .join("\n");
}

// ---------------------------------------------------------------------------

const report = { ollamaUrl };
const hardware = await detectHardware();
report.hardware = hardware;
const budget = memoryBudget(hardware);
log(
  "Zarduk local model doctor",
  "",
  "Hardware",
  `  ${hardware.cpu} · ${hardware.cores} cores · ${formatBytes(hardware.memoryBytes)} RAM · ${hardware.platform}/${hardware.arch}`,
  ...hardware.gpus.map(
    (g) =>
      `  GPU: ${g.name}${g.vramBytes ? ` · ${formatBytes(g.vramBytes)} VRAM` : ""}`,
  ),
  ...(hardware.gpus.length ? [] : ["  GPU: none detected (CPU inference)"]),
  ...(hardware.dockerMemoryBytes
    ? [`  Docker VM memory limit: ${formatBytes(hardware.dockerMemoryBytes)}`]
    : []),
  `  Memory budget for Ollama: ~${formatBytes(budget.bytes)} (${budget.kind})`,
  "",
);

let version;
try {
  version = (await ollama("/api/version")).version;
} catch (e) {
  report.error = `Ollama is not reachable at ${ollamaUrl}: ${e.message}`;
  if (json) console.log(JSON.stringify(report, null, 2));
  else
    console.error(
      report.error +
        "\nStart Ollama (https://ollama.com/download), or set OLLAMA_URL, then rerun npm run doctor.",
    );
  process.exit(1);
}
const tags = (await ollama("/api/tags")).models || [];
const models = [];
for (const tag of tags.slice(0, 40)) {
  const show = await ollama("/api/show", { model: tag.name }).catch(() => ({}));
  models.push(describeModel(tag, show));
}
const { model: current, source } = await currentModel();
report.ollama = { version, models };
report.current = { model: current, source };
log(`Ollama ${version} at ${ollamaUrl} · ${tags.length} model(s) installed`);
const installedCurrent = models.find(
  (m) => m.name === current || m.name === `${current}:latest`,
);
if (installedCurrent) {
  const pinned = installedCurrent.configuredContext;
  log(
    `  Current model: ${current} (from ${source})`,
    pinned
      ? `  Context window: ${pinned.toLocaleString("en-US")} tokens (pinned in its Modelfile)`
      : `  Context window: not pinned. OpenCode runs use Ollama's server default, usually 4,096 tokens.`,
  );
  if (!pinned || pinned < MIN_CODING_CONTEXT)
    log(
      `  ⚠ This is the usual cause of stalled or timed-out local tasks. OpenCode's first request`,
      `    is ~3.3K tokens and grows with every file it reads; ${MIN_CODING_CONTEXT.toLocaleString("en-US")} is comfortable. Ollama silently`,
      `    cuts off the start of longer prompts, including the instructions.`,
    );
}
log("");

const rec = recommendSetup({ hardware, models, current });
report.recommendation = rec;
const requestedContext = Number(option("context")) || undefined;
if (rec.choice && requestedContext) {
  rec.choice.context = requestedContext;
  rec.choice.needsVariant =
    (models.find((m) => m.name === rec.choice.baseModel)?.configuredContext ||
      0) < requestedContext;
  rec.choice.model = rec.choice.needsVariant
    ? contextVariantName(rec.choice.baseModel, requestedContext)
    : rec.choice.baseModel;
  rec.env.CODING_CONTEXT = rec.ollamaEnv.OLLAMA_CONTEXT_LENGTH =
    String(requestedContext);
}
for (const w of rec.warnings) log(`⚠ ${w}`);
if (!rec.choice) {
  if (json) console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}
const { choice } = rec;
log(
  "Recommended setup",
  `  Model:   ${choice.baseModel}${choice.managerModel ? " (specialists)" : ""}`,
  ...(choice.managerModel
    ? [
        `  Manager: ${choice.managerModel} (Project Manager routing, plans and chat; both fit together, ≈${formatBytes(choice.combinedBytes)})`,
      ]
    : []),
  `  Context: ${choice.context.toLocaleString("en-US")} tokens (≈${formatBytes(choice.estimatedBytes)} with q8_0 KV cache)`,
  `  Output:  ${choice.output.toLocaleString("en-US")} tokens per response`,
  choice.needsVariant
    ? `  Studio runs it as ${choice.model} (created automatically; pins the context, shares the weights)`
    : `  ${choice.model} already pins a large enough context.`,
  ...(rec.alternative
    ? [
        `  A larger installed model also fits: ${rec.alternative} (smarter, slower)`,
      ]
    : []),
  "",
);

if (probe) {
  const target =
    choice.needsVariant && !apply ? choice.baseModel : choice.model;
  if (apply && choice.needsVariant) {
    log(`Creating ${choice.model} from ${choice.baseModel}…`);
    await ollama(
      "/api/create",
      {
        model: choice.model,
        from: choice.baseModel,
        parameters: { num_ctx: choice.context },
        stream: false,
      },
      120000,
    );
    log(
      `  Created. Weights are shared with ${choice.baseModel}; no extra disk use.`,
      "",
    );
  }
  log(
    `Measuring ${target} at ${choice.context.toLocaleString("en-US")} tokens (first load can take a minute)…`,
  );
  try {
    const m = await measure(target, choice.context);
    report.probe = m;
    log(
      `  Load ${(m.loadMs / 1000).toFixed(1)}s · prompt ${Math.round(m.promptTps)} tok/s · generation ${m.genTps.toFixed(1)} tok/s`,
      ...(m.loadedContext
        ? [
            `  Loaded context: ${m.loadedContext.toLocaleString("en-US")} tokens`,
          ]
        : []),
      ...(m.gpuPercent !== undefined
        ? [
            m.gpuPercent < 100
              ? `  ⚠ Only ${m.gpuPercent}% of the model is on the GPU; the rest runs on the CPU. Lower the context or pick a smaller model.`
              : "  Fully on the GPU.",
          ]
        : []),
    );
    if (m.genTps && m.genTps < 8)
      log(
        "  ⚠ Generation under 8 tok/s: tasks will be slow. A smaller model will feel much better.",
      );
    const timeouts = timeoutsFromSpeed({
      promptTps: m.promptTps,
      genTps: m.genTps,
      context: choice.context,
      output: choice.output,
    });
    if (timeouts) Object.assign(rec.env, timeouts);
    log("");
  } catch (e) {
    report.probeError = e.message;
    log(`  Measurement failed: ${e.message}`, "");
  }
}

log(
  "Studio settings (.env)",
  ...Object.entries(rec.env).map(([k, v]) => `  ${k}=${v}`),
  "",
  "Ollama server settings (optional but recommended)",
  ...ollamaEnvInstructions(hardware.platform, rec.ollamaEnv),
  "",
);

if (apply) {
  const envFile = path.join(repo, ".env");
  const existing = await readFile(envFile, "utf8").catch(() =>
    readFile(path.join(repo, ".env.example"), "utf8").catch(() => ""),
  );
  await writeFile(envFile, mergeEnv(existing, rec.env));
  report.applied = { envFile, env: rec.env };
  log(
    `Updated ${envFile}.`,
    "Run `npm run docker:up` to recreate the containers with the new model and limits.",
  );
} else {
  log(
    "Apply it with: npm run doctor -- --apply",
    "Studio creates the context-pinned variant itself on start, so a fresh install works without this;",
    "--apply sizes the context, output and timeouts for this machine.",
  );
}
if (json) console.log(JSON.stringify(report, null, 2));
