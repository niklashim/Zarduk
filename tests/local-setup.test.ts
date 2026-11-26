import { describe, expect, it } from "vitest";
import {
  GiB,
  contextVariantName,
  describeModel,
  memoryBudget,
  mergeEnv,
  recommendSetup,
  timeoutsFromSpeed,
} from "../scripts/local-setup.mjs";
import { contextCheck } from "../apps/server/src/models.js";

const qwen4b = describeModel(
  { name: "qwen3.5:4b", size: 4 * GiB, capabilities: ["tools", "completion"] },
  {
    model_info: {
      "general.architecture": "qwen3_5",
      "qwen3_5.block_count": 32,
      "qwen3_5.embedding_length": 2560,
      "qwen3_5.context_length": 262144,
    },
    parameters: "temperature 1\ntop_k 20",
  },
);
const big = describeModel(
  { name: "qwen3:32b", size: 20 * GiB, capabilities: ["tools"] },
  {
    model_info: {
      "general.architecture": "qwen3",
      "qwen3.block_count": 64,
      "qwen3.attention.head_count": 64,
      "qwen3.attention.head_count_kv": 8,
      "qwen3.attention.key_length": 128,
      "qwen3.context_length": 40960,
    },
  },
);
const m1Pro16 = {
  platform: "darwin",
  memoryBytes: 16 * GiB,
  appleSilicon: true,
};

describe("local setup advisor", () => {
  it("reads pinned context and KV layout from /api/show", () => {
    expect(qwen4b.configuredContext).toBeUndefined();
    expect(qwen4b.tools).toBe(true);
    expect(big.kvBytesPerToken).toBe(64 * 8 * 256 * 2);
    expect(
      describeModel(
        { name: "x" },
        { parameters: "num_ctx                        16384\nmin_p 0" },
      ).configuredContext,
    ).toBe(16384);
  });

  it("budgets unified memory below the macOS GPU limit and leaves room for Docker", () => {
    const budget = memoryBudget(m1Pro16);
    expect(budget.kind).toBe("unified");
    expect(budget.bytes).toBe(9 * GiB);
    expect(memoryBudget({ memoryBytes: 64 * GiB, gpus: [] }).kind).toBe("cpu");
    expect(
      memoryBudget({
        memoryBytes: 32 * GiB,
        gpus: [{ vendor: "nvidia", vramBytes: 12 * GiB }],
      }),
    ).toMatchObject({ kind: "gpu" });
  });

  it("keeps a fitting current model and pins its context with a variant", () => {
    const rec = recommendSetup({
      hardware: m1Pro16,
      models: [qwen4b, big],
      current: "qwen3.5:4b",
    });
    expect(rec.choice).toMatchObject({
      baseModel: "qwen3.5:4b",
      model: "qwen3.5:4b-32k",
      needsVariant: true,
      context: 32768,
    });
    expect(rec.env).toMatchObject({
      OPENCODE_MODEL: "qwen3.5:4b",
      CODING_CONTEXT: "32768",
    });
    expect(rec.ollamaEnv?.OLLAMA_NUM_PARALLEL).toBe("1");
  });

  it("warns when the current model cannot fit and suggests one that does", () => {
    const rec = recommendSetup({
      hardware: m1Pro16,
      models: [qwen4b, big],
      current: "qwen3:32b",
    });
    expect(rec.warnings.join(" ")).toMatch(/qwen3:32b needs about/);
    expect(rec.choice?.baseModel).toBe("qwen3.5:4b");
  });

  it("prefers smaller models and caps context on CPU-only machines", () => {
    const rec = recommendSetup({
      hardware: { memoryBytes: 32 * GiB, gpus: [] },
      models: [qwen4b, { ...qwen4b, name: "qwen3:8b", sizeBytes: 5 * GiB }],
    });
    expect(rec.choice).toMatchObject({
      baseModel: "qwen3.5:4b",
      context: 16384,
    });
    expect(rec.warnings[0]).toMatch(/No supported GPU/);
  });

  it("reports when nothing fits", () => {
    const rec = recommendSetup({
      hardware: { memoryBytes: 8 * GiB, gpus: [] },
      models: [big],
    });
    expect(rec.choice).toBeUndefined();
    expect(rec.warnings.at(-1)).toMatch(/ollama pull/);
  });

  it("names variants predictably", () => {
    expect(contextVariantName("qwen3.5:4b", 16384)).toBe("qwen3.5:4b-16k");
    expect(contextVariantName("llama3", 32768)).toBe("llama3:32k");
    expect(contextVariantName("llama3:latest", 16384)).toBe("llama3:16k");
    expect(contextVariantName("qwen3.5:4b-16k", 16384)).toBe("qwen3.5:4b-16k");
  });

  it("sizes timeouts from measured speed within safe bounds", () => {
    expect(
      timeoutsFromSpeed({
        promptTps: 431,
        genTps: 37,
        context: 32768,
        output: 4096,
      }),
    ).toEqual({ TASK_TIMEOUT_MS: "1020000", MANAGER_TIMEOUT_MS: "240000" });
    expect(
      timeoutsFromSpeed({
        promptTps: 20,
        genTps: 2,
        context: 16384,
        output: 2048,
      }),
    ).toEqual({ TASK_TIMEOUT_MS: "3600000", MANAGER_TIMEOUT_MS: "1800000" });
    expect(
      timeoutsFromSpeed({ promptTps: 0, genTps: 1, context: 1, output: 1 }),
    ).toBeUndefined();
  });

  it("updates .env keys in place and appends new ones", () => {
    expect(
      mergeEnv("# c\nOLLAMA_MODEL=a\nKEEP=1\n", {
        OLLAMA_MODEL: "b",
        CODING_CONTEXT: "32768",
      }),
    ).toBe(
      "# c\nOLLAMA_MODEL=b\nKEEP=1\n\n# Local model setup (npm run doctor)\nCODING_CONTEXT=32768\n",
    );
  });
});

describe("health context check", () => {
  it("flags models whose context Ollama will not honour over /v1", () => {
    expect(
      contextCheck("qwen3.5:4b", 16384, { parameters: "top_k 20" }, []),
    ).toEqual({
      model: "qwen3.5:4b",
      required: 16384,
      status: "unpinned",
    });
    expect(
      contextCheck("m", 16384, { parameters: "num_ctx 8192" }, []).status,
    ).toBe("too_small");
    expect(
      contextCheck("qwen3.5-16k", 16384, { parameters: "num_ctx 16384" }, [
        {
          name: "qwen3.5-16k:latest",
          context_length: 16384,
          size: 100,
          size_vram: 60,
        },
      ]),
    ).toEqual({
      model: "qwen3.5-16k",
      required: 16384,
      pinned: 16384,
      loaded: 16384,
      gpuPercent: 60,
      status: "ok",
    });
  });
});

describe("role profile budget on local runs", () => {
  it("trims only the role profile, to ~15% of the context window", async () => {
    const { fitRoleProfile } =
      await import("../apps/server/src/specialist-context.js");
    const { fitForTokens } =
      await import("../packages/shared/src/local-agents.js");
    const guidance = "## Project guidance (AGENTS.md)\n" + "g".repeat(9000);
    const profile =
      "Intro\n```ts\n" +
      "example();\n".repeat(400) +
      "```\n" +
      "p".repeat(20000);
    const text = `${guidance}\n\n## Your role profile\n${profile}`;
    const at16k = fitRoleProfile(text, 16384);
    expect(at16k.startsWith(guidance)).toBe(true);
    const kept = at16k.slice(at16k.indexOf("## Your role profile\n") + 21);
    expect(kept.length).toBeLessThanOrEqual(Math.round(16384 * 0.6));
    expect(kept).not.toContain("example();");
    expect(fitRoleProfile(text, 32768).length).toBeGreaterThan(at16k.length);
    expect(fitForTokens(2400).fit).toBe("local16k");
    expect(fitForTokens(2600).fit).toBe("large");
  });
});

describe("two-model recommendation", () => {
  it("suggests a smaller manager model only when both fit together", () => {
    const small = { ...qwen4b, name: "tiny:1b", sizeBytes: 1 * GiB };
    const mid = { ...qwen4b, name: "qwen3:8b", sizeBytes: 5 * GiB };
    const roomy = recommendSetup({
      hardware: {
        platform: "darwin",
        memoryBytes: 32 * GiB,
        appleSilicon: true,
      },
      models: [mid, small],
      current: "qwen3:8b",
    });
    expect(roomy.choice).toMatchObject({
      baseModel: "qwen3:8b",
      managerModel: "tiny:1b",
    });
    expect(roomy.env).toMatchObject({
      OLLAMA_MODEL: "tiny:1b",
      OPENCODE_MODEL: "qwen3:8b",
    });
    expect(roomy.ollamaEnv?.OLLAMA_MAX_LOADED_MODELS).toBe("2");
    // On a small machine the pair doesn't fit: one shared model.
    const tight = recommendSetup({
      hardware: {
        platform: "darwin",
        memoryBytes: 12 * GiB,
        appleSilicon: true,
      },
      models: [mid, small],
      current: "qwen3:8b",
    });
    expect(tight.choice?.managerModel).toBeUndefined();
    expect(tight.env?.OLLAMA_MODEL).toBe(tight.env?.OPENCODE_MODEL);
  });
});
