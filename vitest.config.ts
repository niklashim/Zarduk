import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 15000,
    fileParallelism: false,
    // Never create context variants on a developer's real Ollama from tests.
    env: { OLLAMA_PIN_CONTEXT: "false" },
  },
});
