import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: process.env.STUDIO_URL || "http://127.0.0.1:4310",
    headless: true,
    trace: "retain-on-failure",
  },
  reporter: "list",
});
