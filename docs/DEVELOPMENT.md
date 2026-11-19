# Development

Normal operation and full browser verification run in Docker; macOS hosts Ollama.
For native TypeScript watch mode with the Docker worker, save this override:

```yaml
# /tmp/studio-dev.yaml
services:
  worker:
    ports:
      - "127.0.0.1:4311:4311"
```

```sh
docker compose -f compose.yaml -f /tmp/studio-dev.yaml up -d worker
docker compose stop studio
PROJECTS_JSON='[{"id":"sandbox","name":"Godot Sandbox","path":"/absolute/path/to/this/repo/sandbox"}]' npm run dev
```

Use a canonical absolute project path. The API snapshots the host directory; the
worker selects the corresponding container directory by project ID. Native
defaults use `127.0.0.1:11434` for Ollama, `127.0.0.1:4311` for the worker and
`./data` for SQLite (separate from the Docker volume). `npm start` requires a
build. Do not run two API instances against one worker: startup resets jobs.

- `apps/web`: React/TypeScript dashboard, Vite, responsive styles.
- `apps/server/src/app.ts`: HTTP API, SSE, real Ollama streaming.
- `apps/server/src/tasks.ts`: persistent queue and cancellation.
- `apps/server/src/worker.ts`: managed OpenCode subprocess adapter.
- `apps/server/src/store.ts`: SQLite tasks, chat, ordered event log.
- `packages/shared`: schemas, types, local routing and state machine.
- `tests`: protocol fixtures, real subprocess cancellation, browser checks.

The repository arrived without `.git`. Initialize Git and configure an identity
to make milestone commits; no existing history is replaced.
