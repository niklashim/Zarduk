# Development

Run `npm ci` and `npm run check` from the repository root with Node.js 24 or newer. This runs the unit and integration tests, type-checks the app, and builds the web and server bundles in `dist/`. To use the default OpenCode integration, start both services with `npm run docker:up`.

For UI development against a running Docker Studio, run `npx vite --config apps/web/vite.config.ts`. Open **http://127.0.0.1:5173**. Its API proxy points to the Studio on port 4310, so edits and task submissions use that Studio’s real data.

## Browser verification

The browser suite submits tasks and changes settings, so never point it at the Studio you work in. The simplest way is:

```sh
npm run test:e2e:isolated                                   # whole suite
npm run test:e2e:isolated -- tests/e2e/studio-create.spec.ts  # one file
npm run test:e2e:isolated -- --keep                         # leave the stack up to inspect
E2E_LIVE=1 npm run test:e2e:isolated                        # also run the @live tests
```

It builds and starts a throwaway stack with its own Compose project, port, workspace and volumes, runs the suite, then removes everything. Your running Studio and its data are untouched. CI runs the same command (the `e2e` job in `.github/workflows/ci.yml`).

The suite passes on a fresh install. Each spec creates the studios, agents and tasks it needs through the HTTP API and removes them afterwards (see the `cleanup` and `studio` fixtures in `tests/e2e/support/fixtures.ts`); never rely on seeded IDs or data left by another test. UI states that need a connected provider or an unusual task (a failed run, an epic awaiting sign-off, a revertable change) are mocked with `page.route`.

Tests that need a real model, a connected provider account or GitHub have `@live` in their title and skip unless `E2E_LIVE=1` is set; they expect Ollama on the host with the configured model. Select them with `--grep @live`. One test is marked `test.fail()` for a known app bug (profile swaps); remove the marker once it is fixed.

To do the same by hand, use a separate checkout, a disposable project library, and a separate Compose project. From the disposable checkout on a Docker Desktop host:

```sh
mkdir -p workspace
export COMPOSE_PROJECT_NAME=zarduk-check STUDIO_PORT=4320 PROJECTS_ROOT=./workspace WORKSPACE_PATH=./workspace
npm run docker:up
docker compose --profile test run --build --rm e2e
npm run docker:down
```

The test container reaches Studio on its internal port. The project-folder test opens `sample-project/app` below `PROJECTS_ROOT` (the isolated runner creates it); elsewhere create that folder or set `E2E_PROJECT_FOLDER` to another relative path.

## Optional Codex CLI bridge

The standard Docker stack runs Studio and the OpenCode worker. **Settings & Connectors → Codex** uses that worker for ChatGPT sign-in and approved tasks. The separate CLI bridge supports the legacy read-only adapter and keeps its own login in a Docker volume. Starting the bridge alongside the default stack leaves the dashboard on OpenCode.

For CLI bridge work, `npm run docker:codex` adds the bridge using `docker/compose.codex.yaml`. Use `npm run codex:login` and `npm run codex:status` for its separate CLI session. Stop that stack with `docker compose -f compose.yaml -f docker/compose.codex.yaml down`.

Browser tests, benchmarks, and project verification write generated output under the ignored `test-results/` directory.

## Source layout

- `apps/web` contains the React dashboard.
- `apps/server/src/app.ts` serves the API and streams events. `store.ts` persists tasks, chat, and events in SQLite.
- `apps/server/src/opencode-gateway.ts` runs the default Docker worker. `worker.ts` contains the legacy subprocess adapter.
- `packages/shared` contains schemas, types, and routing rules.
- `tests` contains integration fixtures and Playwright scenarios.
