# Studio status — 2026-11-15

## Working and tested

- Local dashboard on **http://127.0.0.1:4310**, Docker API/SQLite and isolated
  OpenCode worker, native Ollama and authenticated macOS Godot bridge.
- Qwen chat and direct schema-validated LOCAL/CLOUD classification. No coding
  tools are used for classification. Provider and specialist are independent.
- Six specialists discovered from the preserved project `AGENTS.md`/TOML files.
  Actual task-derived statuses, event logs, FIFO execution and cancellation.
- Reviewed local execution, conservative cloud guards, persistent proposals and
  explicit handoff approvals. Failed local jobs can propose, never automatically
  execute, cloud escalation. Two manual retries maximum per retry chain.
- Git checkpoint plumbing with an alternate index/ref, preserving HEAD/staging.
  Risk-marked runs require consent and a successful checkpoint before editing.
- Isolated Godot 4.7.2 headless recovery-mode import/scan with actual output,
  exit code and errors; standalone parser check for the locally generated script.
- Refresh/restart recovery from M1 retained; approvals are preserved as pending
  rather than automatically interrupted or launched.

## Verification record

- **17 unit/integration tests pass**, including routing-policy overrides,
  immutable proposals, cloud approval without execution, risk/agent checks,
  discovered roles, real Git refs, unchanged staging, SQLite recovery, event
  replay, queue serialization and real process-tree cancellation.
- **Five Docker Chromium tests pass**: actual Qwen LOCAL and CLOUD recommendations
  through the UI without starting tasks, navigation, task draft accessibility and
  1440/1024/390 px responsiveness. Final UI checks include preserving page position
  while chat history loads. Screenshots are in `test-results/`.
- TypeScript/Vite production builds pass locally and in Docker. The browser
  image now includes Git so its checkpoint test exercises real plumbing.
- Live local task `3fd33c63-30ed-4f37-9fe4-71e86e7ffc89` ran through OpenCode as
  `room_gameplay`, provider `local`, model `qwen3.5:4b`, exited **0**, and added
  `sandbox/studio_probe.gd`. It emitted real CLI events/session ID and a measured
  changed-file result. Checkpoint:
  `refs/studio/checkpoints/878598b6-beac-4d62-bfe0-c7d95d1b9aaf`.
- A cloud smoke-check task remains **awaiting_approval**, with no approval time,
  start time or PID. Setup has made **no Codex/cloud inference request**.
- Native Godot bridge checks: sandbox run `10b13ad1-8c92-4f4d-9ecf-275b1daab536`
  and copied-game run `50d73e12-e887-4e19-add2-875c1713937c` both completed with
  exit **0**, with actual import logs retained. Gameplay was not launched.
- `studio_probe.gd` passed the real Godot `--check-only --script` parser check
  using an isolated HOME/data directory. The initial standalone attempt hit a
  sandboxed user-data-path error despite exit 0; that attempt was not counted as
  passing. The corrected isolated run contained no engine/script errors.
- The copied game matches the original bytes for `AGENTS.md`, `project.godot`,
  `Survival.md` and every specialist TOML. Original game files and normal player
  saves were not modified.

See [raw live evidence](diagnostics/studio-live-verification.json),
[parser output](diagnostics/godot-probe-check.txt), and
[measured diagnosis](DIAGNOSIS.md). The earlier M1 cancellation/crash-recovery
record is in [IMPLEMENTATION.md](IMPLEMENTATION.md).

## Explicitly unfinished

- **Automated Codex execution is not integrated or verified.** Only CLI metadata,
  safe command preparation, host-path mapping and approval persistence are tested.
  There is no cloud stream, process cancellation or billing test. The approved
  handoff is blocked until the user deliberately runs it or authorizes a later
  adapter implementation/test. No claim of remaining subscription quota is made.
- Godot checks cover import/parse, not the full existing game suite, exports,
  visuals, audio, gameplay correctness or a human playthrough.
- Original game integration remains an isolated copy; syncing changes back needs
  an explicit reviewed diff workflow. It never silently overwrites the source.
- Host OpenCode v2 example is schema-inspected but not installed/execution-tested.
  Studio v1 is the verified coding path. Historical timeout/stuck-stop symptoms
  were not fully reproduced; see the diagnosis's stated uncertainty.
- Remote/two-Mac authenticated transport, dependency graphs, parallel worktrees,
  full per-run diff review, checkpoint restore UI, automatic snapshot retention,
  art generation and release packaging remain future work.

## Startup

```sh
node scripts/prepare-room.mjs /Users/him/Documents/Repo/the_room
npm run host:bridge
```

Keep the bridge terminal open. In another terminal:

```sh
docker compose -f compose.yaml -f compose.room.yaml up --build -d
```

The existing copy and SQLite volume are retained. See the [README](../README.md)
for configuration, tests, teardown and troubleshooting. `PROGRESS.md` is the short
resume record. The dashboard folder originally had no Git repository; no milestone
commit was created. Only the explicitly consented sandbox checkpoint initialized Git.
