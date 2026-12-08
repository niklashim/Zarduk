import { mkdirSync } from "node:fs";
import path from "node:path";
import { gateway } from "./opencode-v2.js";
import { config } from "./config.js";
import { Store } from "./store.js";
import { TaskManager } from "./tasks.js";
import { createApp } from "./app.js";
import { restoreLocalModel } from "./local-model.js";
import { pinContext } from "./context-models.js";
import { organization } from "./organization.js";
import { cancelClaudeLogin } from "./claude-login.js";

mkdirSync(config.dataDir, { recursive: true });
const store = new Store(path.join(config.dataDir, "studio.sqlite"));
restoreLocalModel(store);
if (config.executionBackend === "opencode-v2") {
  config.projects = await gateway("/projects");
  const connection = await gateway("/connections");
  if (connection.managerLocalModel)
    config.ollamaModel = connection.managerLocalModel;
  // Choices saved in Studio (manager and specialist models) win.
  restoreLocalModel(store);
}
// Pin the default model's context window so local tasks are not truncated.
// Background: Studio must start even when Ollama is offline.
// Agents with their own model are included: Studio plans and chats with the
// same pinned model their tasks run on, so Ollama keeps one copy loaded.
const ownModels = organization(store)
  .instances.filter((a) => a.enabled && !a.removedAt && a.preferredModel)
  .map((a) => a.preferredModel as string);
for (const model of new Set([
  config.opencodeModel,
  config.ollamaModel,
  ...ownModels,
]))
  void pinContext(model);
const tasks = new TaskManager(store);
await tasks.recover();
const { app, close } = createApp(store, tasks);
const server = app.listen(config.port, config.host, () => {
  console.log(`Studio V3: http://${config.host}:${config.port}`);
  tasks.pump();
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    close();
    cancelClaudeLogin();
    void tasks
      .shutdown()
      .catch((error) => console.error("Worker shutdown:", error.message))
      .finally(() => {
        server.close(() => {
          store.close();
          process.exit(0);
        });
      });
    setTimeout(() => process.exit(1), 10000).unref();
  });
