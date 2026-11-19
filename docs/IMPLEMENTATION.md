# Implementation record and next milestones

## M1 — functional vertical slice

- [x] React/TypeScript/Vite frontend, Node/Express backend, shared schemas/types.
- [x] Docker Compose on ARM64: dashboard/API plus an isolated OpenCode worker.
- [x] SQLite WAL persistence for tasks, project chat and ordered events.
- [x] Live Ollama health/model detection, real streamed Qwen chat, stop and errors.
- [x] Pinned OpenCode CLI detection and real task execution in an allowlisted sandbox.
- [x] Actual stdout/stderr/JSON events streamed to the browser over SSE.
- [x] FIFO editing queue, process/session IDs, timestamps and truthful exit status.
- [x] Process-group cancellation, timeout/output caps, explicit retry as a new run.
- [x] Startup worker reset and interrupted-state recovery; no automatic reruns.
- [x] Before/after content hashes, actual changed-file paths, explicit comparison errors.
- [x] Responsive reference-inspired dashboard; Studio, Agents, Tasks, Runs, Logs,
      Project and Settings views; keyboard-accessible task approval dialog.
- [x] Local-only routing; cloud submissions rejected server-side with no paid fallback.
- [x] Localhost host/origin checks; no browser shell, host credentials or Docker socket.
- [x] Unit/integration tests, Docker browser tests, safe environment example and setup docs.

The API supports the broader state vocabulary (`awaiting_approval`, `validating`,
`blocked`) but M1 does not claim those later milestone workflows are implemented.
User review occurs in the local task launch dialog; chat itself never launches work.

## Verification

Verified on 2026-11-15 using macOS arm64, Docker Desktop, Linux ARM64 Node 24,
OpenCode 1.19.5 and the host's actual Ollama `qwen3.5:4b` model:

- Production TypeScript and Vite build succeeded locally and in Docker.
- 12 unit/integration tests passed. Fixtures are limited to tests; subprocess
  cancellation uses a real parent and descendant process.
- Four Docker Chromium browser tests passed: connection/navigation/task dialog
  and responsive layouts at 1440, 1024 and 390 px. Screenshots were visually
  inspected. The final rerun also passed the mobile composer placement check.
- Live manager chat returned an actual Qwen response and persisted it.
- Live OpenCode task `12557d18-c0c0-419d-8a4b-e3683f7296ab` created `sandbox/welcome.gd`,
  exited 0, and emitted real tool/step events. Session:
  `ses_e1f4a7e7fffeFTw4Lwnplo9Y6C`. An independent hash comparison recorded the
  added file. This is an execution check, not Godot validation.
- A final run using the current managed permissions and `--pure` successfully
  read and edited `welcome.gd`, exited 0, and recorded a measured modification
  (run `0614f6fd-a1d8-4fa8-9b80-e5b80ce3f3cf`).
- A second real run was cancelled; the process disappeared from the worker's
  `/proc` directory. No simulated task execution was substituted.
- API container SIGKILL/restart stopped the worker run, marked it interrupted,
  and retained completed tasks, chat and logs in the SQLite volume.
- `npm audit` reported zero vulnerabilities in the application lockfile. This
  does not assert an audit of the separate prebuilt OpenCode binary.

The host sandbox prevents native Chromium launch; browser tests run successfully
inside Docker. Docker/npm caches used temporary paths to respect workspace write
permissions. These environment workarounds are not required by normal users.
The input folder had no Git repository, so no milestone commit was created.

## M2 — Godot and safety

- [ ] Implement executable allowlist/detection and Godot version inspection.
- [ ] Run supported headless editor/script checks with timeout, captured output,
      exit status and validation results. Keep unavailable distinct from passed.
- [ ] Add dirty-tree review and explicit consent for Git checkpoints/branches.
- [ ] Add per-run textual diffs, including pre-existing untracked files, and a
      review workflow for partial changes after cancelled/interrupted runs.
- [ ] Add typed, schema-validated manager task proposals with editable breakdowns.
- [ ] Add deterministic cloud routing plus persisted explicit approval records;
      keep credentials server-side and prevent all automatic paid fallback.
- [ ] Add bounded manual retry policy, richer blocked states and recovery controls.
- [ ] Review managed config behavior before connecting a production repository;
      strengthen per-project isolation if supporting untrusted repositories.

## M3 — specialized agents

- [ ] Configurable Godot coder, shader/environment artist, dialogue writer and
      read-only QA definitions with actual provider/model/capability assignment.
- [ ] Dependency validation/graph, blocked dependency states and capped retries.
- [ ] Per-working-tree writer locks; parallel QA only with enforced read-only
      mounts or isolated worktrees. No concurrent editors in one tree.

## M4 — two Macs

- [ ] Authenticated remote dashboard access, authenticated inference gateway and
      endpoint allowlisting beyond loopback.
- [ ] M1-to-M3 connection tests, timeouts/reconnect behavior and transport security.
- [ ] Host-side resource agent for macOS/Apple GPU metrics where reliably available.
- [ ] Document trust boundaries; never expose unauthenticated Ollama or execution.
