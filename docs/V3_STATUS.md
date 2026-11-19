# Version 3 implementation and verification

Verified on 2026-11-15 on the M1 Pro, using native Ollama and Godot with Docker
for the dashboard API, browser tests and isolated OpenCode worker. The previous
M1–M3 dashboard, chat, router, project selector and task history are retained.

## Implemented by milestone

| Milestone | Delivered                                                                                                                                                                                                                                                                                                                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V3.1      | Seven canonical Devs; legacy mapping with original SQLite row backups; per-project discovered-model preferences; direct Ollama manager decomposition; editable persistent plans; validated dependency DAG; priority scheduling; bounded explicit retries; recovery without replaying interrupted runs.                           |
| V3.2      | Real OpenCode runs with selected local model; connecting/running states and process/session logs; task-linked native Godot validation; dependency-linked QA tasks; actual process cancellation; pre-run repository status/checkpoints; bounded file diffs and owner review decisions; risk/cloud approval and rejection records. |
| V3.3      | Two independently drawn SVG pixel-art rooms, seven distinct Dev characters/desks, snowy window, warm office decoration, cold infrastructure room, clickable stations, accessible inspectors and task board.                                                                                                                      |
| V3.4      | Character movement and animations from actual shared task state; real provider availability/loaded models; active connection effects; completion/failure/approval states; dashboard SSE reconnect/snapshot recovery; mobile panning, text controls and reduced motion.                                                           |
| V3.5      | Unit/integration and Docker Chromium coverage; real manager plan → OpenCode → dependent native Godot run; actual cancellation and SIGKILL recovery checks; rendered desktop/phone screenshots; documented startup and limitations.                                                                                               |

Canonical roles: `dev_manager`, `dev_gameplay`, `dev_world`, `dev_character`,
`dev_qa`, `dev_art`, `dev_audio`. Existing AGENTS.md and specialist files are read,
not rewritten. A task separately records canonical role, optional project agent,
provider, selected model, execution tool and task ID. The `room_art_audio` source
can inform both art and audio roles; a historical combined-role task maps to
`dev_art` while retaining its original ID.

Plans remain explicitly reviewed before activation. Ready local subtasks then
execute in priority order without further prompts, with one writer globally.
Cloud or unapproved risky tasks wait. Dependency failures do not release their
dependants. There is no automatic cloud escalation or paid execution.

## Actual verification

- 29 unit/integration tests in six files pass. They cover canonical migration,
  DAG rejection, routing/risk policy, model settings, plan activation/idempotency,
  dependency release, approval enforcement, real temporary SQLite/Git, bounded
  subprocess cancellation, linked QA protocols, diffs, review and shutdown.
  Test-only provider fixtures are confined to tests.
- Eight browser tests pass against the real running stack. Existing dashboard
  navigation and Qwen LOCAL/CLOUD routing remain working at 1440/1024/390 px.
  Studio World inspectors, manager entry, phone layout and reduced motion pass.
  The final complete rerun passes all 29 unit/integration and 8 browser tests;
  both release containers are healthy and published only on loopback.
- Real Qwen decomposition produced a two-step plan. After owner review scoped
  its disposable file, OpenCode 1.19.5 / `qwen3.5:4b` created
  `sandbox/v3_world_smoke_1794778202491.gd` in **42.497 seconds**. Task
  `c06bf979-9e55-4ce8-8b40-2d977c7f48dd` completed with exit 0, streamed tool
  events, session ID, checkpoint, actual changed path and unified diff.
- Dependent QA task `917ab7a1-2b21-4fb0-82c2-97726537c2b7` waited for the code
  task, then completed in **3.085 seconds** with native Godot
  `4.7.2.stable.official.ed1daf0bf`, real import output and exit 0.
- Every pre-existing sandbox file matched its pre-run checkpoint content after
  the coding run. No original game file was changed by this verification.
- Actual OpenCode cancellation completed with no edits. A forced SIGKILL of the
  API recovered the active task as interrupted with exactly one worker start;
  persisted plans and pending cloud approvals survived without cloud execution.
  Queued local analysis resumed exactly once; dependent work remained waiting
  on the interrupted prerequisite. An orderly restart also recorded interruption
  and waited for active execution before closing SQLite.
- Native Godot cancellation stopped its actual validation process and recorded
  a cancelled task/report. Production dependency audit found zero vulnerabilities.
- TypeScript checking and the production Vite/server build pass.

Repeated real execution also completed with the project-specific agent ID stored
separately: a second coding task took **88.753 seconds**, followed by **3.177
seconds** of QA. These observed coding durations vary; they are not a latency
guarantee. Repeated browser runs retain prior smoke tasks, so task titles include
their unique file name to keep selectors unambiguous.

Raw evidence:
[live plan and QA](diagnostics/v3-live-verification.json),
[process cancellation and restart](diagnostics/v3-recovery-verification.json),
[native Godot cancellation](diagnostics/v3-godot-cancellation.json).
Screenshots are generated under `test-results/studio-world-desktop.png`,
`studio-world-phone.png` and `studio-world-running.png`.

## Art and event implementation

`apps/web/src/studio-world.tsx` contains original code-drawn pixel sprites and
separate SVG furniture, architecture and station elements, following the supplied
`office.png` direction. No external asset pack, flattened background image,
generation provider, full game engine or new runtime dependency was introduced.
All seven characters have stable colors and appearances. Idle breathing is
decorative; activity, walking destinations, warnings, approvals and server
connections come from backend state. No percentage is invented.

The native bridge now uses **127.0.0.1:4313**, matching `compose.room.yaml`.
A prior bridge on 4312 could not be stopped under the execution sandbox and was
left untouched; current verification uses only the updated 4313 bridge.

## Limitations and remaining work

- **Codex is a prepared, approval-gated handoff only.** Execution is disabled,
  unconfigured and unverified. Approval records consent and a suggested manual
  CLI command; it does not invoke a cloud model. Adding real hosted execution
  needs an explicitly configured adapter and separate end-to-end verification.
- Image generation and audio generation are unavailable. Art/audio Devs can
  perform supported code and integration tasks through the local worker.
- Godot checks isolated editor import/parse in recovery mode. It does not run
  gameplay, arbitrary project test scripts, audio generation or export builds.
- OpenCode's constrained worker denies shell, network tools, external paths and
  subagents. Some coding tasks cannot be completed within those permissions.
  Unsuccessful local work reports failure and requires an explicit retry or
  separately approved cloud proposal; autonomous self-repair loops are bounded
  manual retries rather than unrestricted agent operation.
- Significant local changes execute only after owner scope/risk approval in an
  authorized workspace. Diffs are reviewed **after execution**; this release
  does not stage patches for preview/apply or automatically roll back rejected
  changes. Binary/large diffs explicitly report their display limits.
- Existing originals remain outside writable game mounts. Moving approved work
  from `.local-projects/the-rooms` into the original game is a manual review step.
- A failed/cancelled dependency remains waiting with its reason. Retry creates a
  new task ID; cancel/replan or explicitly create a new dependency chain to
  replace it. No automatic dependency retargeting is performed.
- The API is not a project creation/file-browser interface. Add authorized project
  roots through PROJECTS_JSON, Docker mounts and the bridge allowlist together.
  Model preferences are editable; provider origins/context budgets use config.
- Studio World uses simple 2.5D SVG geometry and transitions, not pixel-level
  reproduction of the concept image or office collision/pathfinding simulation.
- Validation snapshots/logs persist until manually cleaned. Resource readings
  identify their Docker/host scope. Cloud quotas/cost estimates are unavailable.

## Start and test

From the repository, with native Ollama running and an installed local model:

```sh
node scripts/prepare-room.mjs /Users/him/Documents/Repo/the_room
npm run host:bridge
```

Leave the bridge terminal running. In another terminal:

```sh
docker compose -f compose.yaml -f compose.room.yaml up --build -d
```

Open **http://127.0.0.1:4310**. Do not start a second bridge if the current one is
already listening. For a generic sandbox without native bridge integration:
`docker compose up --build -d`.

```sh
npm test
npm run build
npm run format:check
docker compose -f compose.yaml -f compose.room.yaml --profile test run --build --rm e2e
# Explicit live test while the queue is idle; restarts only the local test API:
STUDIO_ALLOW_RESTART_TEST=1 node scripts/verify-v3-recovery.mjs
```

The browser suite includes real local inference and an additive sandbox coding
task, so allow it to finish before restarting the stack. No model downloads or
cloud inference are part of these tests. On this managed execution host, Docker
CLI access used `DOCKER_CONFIG=/tmp/zarduk-docker` and
`DOCKER_HOST=unix:///Users/him/.docker/run/docker.sock`; a normal Docker Desktop
terminal can use the commands above directly.
