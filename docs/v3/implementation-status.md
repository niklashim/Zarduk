# Zarduk V3 implementation status

## Persistent Studio handoff and specialist review — deployed 2026-11-17

Studio submissions now immediately create a durable task, before routing starts.
The same task ID follows manager assignment, local specialist preparation, owner
review and execution. Plans and phase logs appear in both Tasks and World and
survive navigation/reload. Local execution also waits for plan approval. Existing
cloud permission/checkpoint controls remain enforced. Standalone routing and
advanced manual task APIs remain compatible.

The missing14:34/14:35 Godot requests were saved only as routing proposals by the
old two-click UI. Recovered only those two into real tasks: Evidence Collector
`77085484-9a19-42bd-ba3e-4fe4929b8f33` and Godot Shader Developer
`43699fec-1ca7-4d2e-b917-f8806ecede6e`. Both now have actual local16k plans and
await owner approval; neither has an execution session or start time.

The durable queue deduplicates request IDs, shares the inference lease, supports
abortable cancellation and bounded explicit retries, and never automatically
replays interrupted inference into execution. Offline local preparation waits on
inventory checks. Restart during active preparation reports failure and requires
explicit retry; queued preparations resume. Specialist preparation is tool-free:
file-specific assumptions remain unverified until approved execution.

**Verified:**122 automated tests, production build and13 focused browser checks
passed. A real read-only local task completed through OpenCode after explicit test
approval using qwen3.5-16k:latest, with actual usage and no modified files. It and
its temporary room/agents were archived. Recreated the API container and confirmed
both recovered plans/tasks survived byte-for-byte. All126 original task records
and170 original agent records remained unchanged. Worker and owner game files
were untouched. The native16k default and enabled fallback policy persisted.

A real-record UI check found cloud-waiting characters stacked at one terminal.
They now use separate clickable places, with overflow waiting at their own desks.
Both recovered tasks are accessible in Tasks and the World inspector. Initial
browser failures (offline Ollama, cleared-history fixture assumption and overlapping
characters) were corrected and the final checks pass.

Free hosted manager execution is still rate limited until its saved provider
retry deadline. Owner-authorized native Ollama fallback worked. No paid/cloud
execution ran; cloud execution remains unverified by this change. No broader V3
milestone is marked complete by this targeted repair.

Evidence: [submission/recovery checks](evidence/studio-intake/).
Startup: `npm run docker:up`, then <http://127.0.0.1:4310>. Keep native Ollama running.
This section supersedes older workflow/fallback descriptions below.

## Room instructions and trusted project execution — deployed 2026-11-17

The header now opens actual repository folders from the mounted project library
(default parent of Zarduk). Selected folders are used in place. The Project tools
mode enables edits, terminal/build/test commands and public internet in the Linux
Docker worker. Both owner rooms are enabled; new/cloned agents inherit their room’s
access. Restricted mode remains available. This is trusted container execution,
not an OS sandbox; the selected folder sets the working directory. Sensitive
remote operations still need explicit task scope/credentials, and cloud execution
still requires approval. Existing tasks retain their original frozen scopes.

The manager receives the current room’s full saved `agent.md` instructions, selected
workspace and capability/skill metadata. It chooses a specialist; the Project Manager
coordinates rather than being a normal execution target. Default routing excludes
other rooms. Proposals record reviewed profile IDs/hashes/counts, shown in a compact
UI disclosure. Effective project instructions are retained to200k characters; manager
profiles have an explicit320k limit. Project guidance files are not overwritten.

The configured free manager is discovered **DeepSeek V4.1 Flash Free**. An actual
request returned **HTTP429 until 18 November,00:00 UTC (01:00 Berlin)**. Routing now
stops clearly instead of silently using Ollama or paid inference. There is no
implicit alternative-model retry. Two live-manager UI checks are skipped honestly
until provider availability returns. Live free handoff remains unverified.

**Verified:**95 automated tests/build;24 distinct browser checks pass (23 broad plus
one corrected background fixture; final5 UI checks repeated successfully after the
last build). Actual local OpenCode execution used shell, fetched HTTPS example.com
with200, wrote an SVG inside the selected test project, and captured a checkpoint,
changed files and real usage. No paid model task ran. Temporary fixtures were archived
and their history soft-hidden. The forced restart retained registered folder IDs,
OpenCode ChatGPT sign-in, standard Sol and manager preference. All99 pre-deployment
task records remained identical. Existing dashboard/World/history controls still work.

The worker-owned catalog persists and loads before queue recovery. Mount root changes
cannot silently rebind old project IDs; traversal/symlink/concurrent registration
are tested. File comparison can report limits without blocking trusted execution;
symlink targets are excluded from review output. Cloud edits retain checkpoints.

Start with `npm run docker:up`, then **Workspace → Open project folder… → Project
tools**. Add the desired graphics/UX agents to that room. Vector/code asset creation
is available; external raster/audio generation still requires its own provider.
A fresh task uses the new profile; old retries preserve their old snapshots.

Evidence: [project flow](evidence/project-flow/). README documents usage and limits.
Older entries describe previous states and are superseded by this section.

## Subscription model failure repair — 2026-11-16

The owner signed into OpenCode successfully. Their approved Docker news task failed
with actual provider error **Unsupported service_tier: flex**. The prior selector
searched for a Codex-named model and otherwise took the last catalog entry, which
was `gpt-5.6-luna-flex`. This was a model-selection bug, not an authentication error.

Approval and execution now share one selector that prefers the newest discovered
standard GPT Sol (`openai/gpt-6.1-sol` in the observed catalog), excludes service-tier
variants and refuses arbitrary fallback. Connectors shows the selected model;
approval logs record it. Provider failure messages now reach task logs without
response bodies or headers. Docker news requests receive read-only access to
relevant official Docker sources. General shell/network permissions stay restricted.

89 automated tests and production build pass, including the exact problematic
catalog ordering, legacy Flex approval recovery, strict worker model selection,
provider error extraction/redaction and news-source scoping. Deployed both healthy containers. Metadata confirms authenticated OpenCode and
`openai/gpt-6.1-sol`; the connector browser check passes (7.7s), including the
displayed default model. All pre-deployment task records remain unchanged. No
hosted task was rerun: the owner must choose Retry and approve a new run. The
original failure record is preserved.

Evidence: [Sol model repair](evidence/sol-model-fix/).

## OpenCode wrapper — deployed 2026-11-16

Default Docker now runs one persistent OpenCode **2.3.0** gateway for manager
routing/chat/planning and all specialist execution, including local Ollama and
approval-gated ChatGPT subscription tasks. Connectors provides its real device
sign-in flow and discovered free-manager selection. The Mac Codex CLI login is
separate; the owner has not yet signed OpenCode in. No paid task was executed.

The observed free manager returned HTTP 429 with a retry deadline. The gateway
persists that deadline and falls back to local Ollama through OpenCode, with actual
model/fallback information. It never retries through another free model to evade
limits or switches to a paid manager. Free hosted routing is not verified beyond
the rate-limit response. The remaining token quota is unavailable.

Real local app task `e185f2f7-8661-4065-b3ac-86bca2784220` completed a workspace
README review in **9.837 seconds**, with real session logs/token usage and no file
changes. Actual gateway tests verified authentication, cloud/workspace/edit
admission denials, duplicate rejection, a read-only edit tool denial, session
cancellation and confirmed idle. Journal and task data survive container restarts.
Cloud edits require the instance's explicit workspace edit permission plus a
checkpoint approval; live cloud execution remains unverified pending owner login.

Old blocked handoffs now say **Manual run pending** and can receive fresh explicit
execution approval. The optional Terminal handoff is collapsed. Old cancelled work
is preserved. All 87 task records present before deployment remain unchanged.
Identified test fixtures are reversibly hidden from history, with cleanup in tests.

**85 automated tests and build pass. 25 distinct browser checks pass** (22 in the
broad run; the three failures were fixed and passed in a focused 28.1s rerun).
The fixes cover Ollama's OpenAI-compatible thinking setting, retired Godot test
assumptions, the compact World layout and test cleanup. Manager activity connects
to the actual OpenCode station. The native Mac browser executable was unavailable;
existing Docker Chromium performed the successful UI tests. Focused formatting passes.

Start: `npm run docker:up`; open http://127.0.0.1:4310, then **Connectors → Connect
ChatGPT subscription**. After sign-in, enable approved tasks if needed, choose
**Codex** in the header and explicitly approve the queued task's scope. A host bridge
is no longer needed for the default path. Older entries below describe earlier states.

Evidence: [OpenCode wrapper](evidence/opencode-wrapper/), including real provider
rate-limit response, local task/events, gateway permissions/cancellation checks,
restart/task preservation and test logs. README documents setup and limitations.

## Execution selector and task history — 2026-11-16

Implemented an accessible browser-persistent header **Auto / Ollama / Codex** switch.
Auto keeps existing routing. Explicit choices override provider recommendations
and preferences; modes are frozen in reviewed proposals and new tasks. Changing
the header never changes prior work or authorizes cloud execution. Both Studio
review and Tasks submissions use the selection. Cloud tasks still wait for approval.

**Clear history** reversibly hides terminal rows in the selected view; **Restore
history** restores them after reload/restart. A separate SQLite table preserves
original task JSON, logs, usage and dependencies; pending and active work stay put.
A startup room-selection race found during browser checks was fixed: explicit
selection wins over bootstrap, stale/wrong-scope agents cannot populate task forms.

82 automated tests and production build pass. All three modes were checked through
real local Qwen routing without creating tasks or using hosted inference. All 21 browser checks passed before the subsequent OpenCode migration above.
Hosted execution was not initiated as part of this work.
Evidence: [execution/history](evidence/execution-history/).

## Docker connector follow-up — 2026-11-16

Built/tested a pinned Linux ARM64 Codex 0.169.0 connector with private networking,
read-only workspace, separate login/state volumes and no host credential mount.
Actual Docker test: container/CLI start, HTTP auth works and filesystem writes are
denied. Codex's restricted command sandbox is **blocked by namespace permissions**
on this Docker host. A startup probe disables execution and rejects even approved
run requests with HTTP 503 before inference; no sandbox bypass or added privileges.
The optional Docker connector is **not operational for cloud execution here**.

The owner-enabled native bridge remains authenticated and the live dashboard stays
on it. Test container stopped. Source-only Docker-aware UI/API changes compile;
78 automated tests, production build and formatting pass. README includes a native
`nohup` command for closing Terminal, optional container setup/login and rollback.
No hosted inference was executed. Evidence: [container probe](evidence/container-connector/probe.json).

## Compact owner workspace — 2026-11-16 (UI complete; live Codex verification pending)

Studio is reduced to a request box, four small activity counters and current work.
The primary navigation is Studio, Studio World, Agents, Tasks, Logs, Connectors.
Tasks incorporates former Runs details/history, elapsed time and reported tokens;
remaining quota is unavailable. Agents combines current room members and the full
categorized library. World characters and agent cards have safe archive × controls.
Advanced settings and workspace details are under Connectors; instructions and
skills remain accessible without crowding the main pages.

An optional approval-gated native **read-only Codex executor** is implemented, with
bounded execution, real event/usage parsing, cancellation and restart safeguards.
It starts disabled. The running older host bridge must be restarted in its normal
Terminal to expose it. Cloud editing still uses the existing manual handoff.
No hosted inference was authorized or executed: actual live Codex execution remains
unverified. Local process/provider fixtures, native sign-in/approval metadata checks
and CLI permission-profile parsing were exercised; nested Seatbelt execution is
blocked inside the current agent environment. See README for the exact distinction.

**76 unit/integration tests**, production build and **19 final live browser checks
(29.3s)** pass, including archive, agent removal/history preservation, instruction
revisions, approvals, navigation and responsive layouts. Screenshots inspected;
final API image deployed on localhost:4310 and the worker remains healthy. All
**59** pre-update task records and active agent IDs are preserved. Cloud execution
remains disabled. Evidence: [compact workspace](evidence/compact-workspace/).

## Current product direction — general AI workspace, 2026-11-16

The owner requested the entire Agency Agents library, then explicitly replaced the
Godot-centric setup with a general AI workspace. This supersedes game-specific
startup/default-team expectations in older milestone text. Foundational Core API,
authorization, scheduling and RAG work remains backlog work.

- **Library:** all **283** upstream profiles, **18** categories, pinned revision
  `8ae6164602c95ca78828b148b9052460ee426885`; 8 sanitized, zero failures. Local clone
  and MIT/source hashes retained; no upstream installer or profile commands run.
  Search, category purposes/counts, pagination, local preview, drag-to-room and
  accessible button placement are working. Multiple independent instances reuse
  one model service. Full-library config export/preview (4.68 MB) validated.
- **Workspace:** `workspace/` is the active authorized folder. One base Compose
  startup; neutral manager/engineer/reviewer, infrastructure and existing custom
  agents. Instances start read-only. Workspace AGENTS.md is bounded/redacted and
  regular-file-only. The original game team/engine skills are retired from defaults.
- **Cleanup:** copied game, sandbox/Git history and validation artifacts archived
  without deleting files at `data/archive/godot-setup-2026-11-16/`. Old prompts/native
  validator/verification scripts retained under `docs/legacy/godot/`. Original game
  repo untouched. No game projects are mounted in the active worker.
- **History:** 54 pre-migration task records are preserved. Archived workspaces have
  read-only task/log views; approval/retry cannot silently redirect their scopes
  into the new workspace. Old global events are hidden by default using a persisted
  migration event boundary, and remain available in archived history.
- **Execution:** real new-workspace OpenCode task
  `b2986351-2d19-43e4-b1d4-d074c12a4ca8` completed, exit 0, no file changes, using
  local `qwen3.5:4b`. Codex sign-in remains verified via CLI metadata; cloud execution
  remains manual handoff only. No hosted task was executed.
- **Verification:** 70 unit/integration tests + production build pass. Library
  placement tests passed on live Docker. **All 18 final live browser checks passed**
  in 38.0 seconds, including engine-free default UI, archived history, both rooms,
  category search/placement, instructions/revisions, cloud approvals and responsive
  layouts. Registry refresh reuses one catalog snapshot; five-request median for
  the same 11 active agents improved from **599 ms to 57 ms**. The full instruction
  review/reject/rollback/reload browser workflow completed in 3.3 seconds. A final
  shared-station fix excludes archived requests from live pending indicators;
  focused World/approval checks also passed. The new native metadata-only bridge
  was exercised on a temporary loopback port and stopped: private auth enforced,
  Codex sign-in verified, engine routes absent.

Startup and limitations: [README](../../README.md).
Categories/import details: [agent library guide](../AGENT_LIBRARY.md).
Archive/recovery notes: [legacy archive](../legacy/godot/README.md).
Evidence: [bulk import](evidence/agency-library/import-job.json),
[config roundtrip](evidence/agency-library/export-preview.json),
[70 tests/build](evidence/workspace-cleanup/check.log),
[real OpenCode execution](evidence/workspace-cleanup/local-task.json),
[archive manifest/hash check](evidence/workspace-cleanup/archive.json),
[profile completeness](evidence/agency-library/completeness.json),
[preservation/health](evidence/workspace-cleanup/preservation.json),
[configuration roundtrip](evidence/workspace-cleanup/export-preview.json),
[browser results](evidence/workspace-cleanup/browser-final.log),
[registry timings](evidence/workspace-cleanup/registry-comparison.json),
[screenshots](evidence/workspace-cleanup/browser/).

The earlier owner UI and Checkpoint 0 sections below are historical baselines.
Engine validation was previously tested but is intentionally retired from the
current runtime (retired endpoints reject new requests).

## Current owner UI follow-up — 2026-11-16

The owner explicitly prioritized instruction editing, Codex connection visibility,
Zarduk branding, compact panels, and actionable World approvals after Checkpoint 0.
This is a focused extension of the existing app, not completion of the foundation
milestones or authorization for cloud execution.

Implemented:

- **Agent Markdown editor:** Agents → select teammate → agent.md. Strict proposal
  schema, secret/control-character checks, bounded diff and text preview, explicit
  approval/rejection, immutable version fork for the selected instance, persistent
  history, reviewed rollback and transactional local-owner audit. Existing task
  snapshots/other instances keep their instructions. Source/license attribution
  survives forks; project AGENTS.md/TOML files remain untouched. World inspectors
  open the editor for the exact selected instance.
- **Codex connection:** real CLI version/sign-in metadata in Settings and the World
  station. This Mac reports `codex-cli 0.169.0`, authenticated using ChatGPT. No raw
  login output or credentials reach the UI. The adapter remains manual handoff,
  execution unverified; saved instructions and read-only policy reach new commands.
- **Zarduk UI:** renamed browser/header/page/footer; removed fake OS window dots.
  Removed the duplicate Agents roster, collapsed agent creation/configuration,
  skill requirements, policy explanations and connection setup; shortened World
  headings and shared infrastructure summaries. Historical instruction forks stay in
  history without flooding the template picker. Agent selection opens a compact
  editor; the main dashboard remains available.
- **Approval inspector:** waiting agents show the request, reason, workspace,
  inference provider, read/edit scope and approve/reject controls at the top.
  The approvals board filters to pending requests. Inspector task data preserves
  actual instance IDs rather than avatar role aliases.
- **Operator docs:** README now provides startup, Codex sign-in/bridge/handoff
  steps, instruction editing and accurate limitations without the old duplication.

Verification: **58 unit/integration tests passed**, TypeScript/production build
passed, **13 live Chromium checks passed** (27.8 seconds), desktop and phone
screenshots inspected. Coverage includes editing/review/rollback/reload, instance
isolation, skill drag/drop, World approval/rejection without execution, exact-agent
editor navigation, Codex metadata, both rooms, live Qwen routing, reduced motion,
and responsive layouts. The repeat after the final label/catalog cleanup also passed.

Real `qwen3.5:4b` analysis task `132edcd1-69a6-410d-b13f-3b3663aa4aff`
completed with approved instructions and returned `ZARDUK INSTRUCTION CHECK`.
Native Godot validation `8e286290-8cf3-4e4c-86a9-67414c4c3c3f` completed,
exit 0 (isolated editor import/parse only).

Evidence: [test/build log](evidence/owner-ui/check.log),
[browser log](evidence/owner-ui/browser-final.log),
[real local task](evidence/owner-ui/local-instructions-task.json),
[Godot report](evidence/owner-ui/godot-validation.json),
[preservation check](evidence/owner-ui/preservation.json),
[DB integrity](evidence/owner-ui/database-check.log),
[deployment](evidence/owner-ui/deployment-final.log).

Limits: local owner UI only; scoped principals, agent-authored revision attribution,
MCP revision tools and centralized authorization remain pending. V3-012 is partial,
not fully accepted against its foundation dependencies. Direct Codex execution,
streaming/cancellation/result import remain unimplemented and no hosted inference
was initiated. The current bridge is on **4314**; the older 4313 process could not
be signalled by this sandbox and was left untouched. No new major dependencies
or models were installed.

A consistent pre-deployment SQLite backup is retained inside the existing volume
at `/data/before-owner-ui.sqlite`; it and the live DB passed `quick_check`. All 49
pre-existing task records and original agent instances are unchanged; all eight
protected original/copied project instruction files match their baseline hashes.
Fixture instances are archived, preserving their history.

## Checkpoint 0 baseline

**V3-001 complete, verified 2026-11-16.** The baseline below predates the owner UI
follow-up. V3-002 remains the next dependency-ordered foundation ticket.

The authoritative roadmap is the supplied
[`AI_Studio_V3_Implementation_Backlog.md`](implementation-backlog.source.md), copied
verbatim from `/Users/him/Downloads/AI_Studio_V3_Implementation_Backlog.md`.
Its SHA-256 is
`41eca9608c2413f30ed062c2d658fda9858a8f0dafc08ab10e089a20a894c76e`.
Earlier milestone reports are historical evidence, not the governing backlog.

Status vocabulary:

- **Verified working:** supported by implementation and reproducible tests or
  inspected real execution evidence. Evidence freshness is stated below.
- **Partially working:** useful behavior exists, but backlog acceptance has gaps.
- **Planned:** no qualifying implementation was found.
- **Blocked:** a required external integration/configuration or authorization is
  absent; the feature must not be represented as operational.

Only V3-001 is declared completed in this checkpoint. Assessments of other ticket
capabilities do not waive their prerequisites or count them as newly delivered.

## Checkpoint 0 results (preserved baseline)

| Check                                    | Result                                                                                                   | Evidence                                                                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit/integration suite                   | **45 passed**, seven files, native Node 26.10.0                                                          | [`native-check.log`](evidence/checkpoint-0/native-check.log)                                                                                   |
| TypeScript + production web/server build | **Passed**, Vite 7.3.8                                                                                   | Same `npm run check` log                                                                                                                       |
| Real Chromium baseline                   | **9 passed** in 26.8 seconds, existing tests against live Docker stack                                   | [`browser-check.log`](evidence/checkpoint-0/browser-check.log)                                                                                 |
| Local/cloud routing                      | Real Qwen classified dialogue LOCAL and complex navigation CLOUD, creating no tasks                      | Browser test `dashboard.spec.ts:3`; captured task count remained 49                                                                            |
| Dashboard/World preservation             | Desktop, 1024 px, 390 px, both departments, inspectors and reduced motion pass                           | [Screenshot directory](evidence/checkpoint-0/browser/); desktop dashboard and infrastructure room visually inspected                           |
| Native Godot                             | **Completed, exit 0** in an isolated sandbox snapshot                                                    | [`godot-validation.json`](evidence/checkpoint-0/godot-validation.json), report `13cd53e1-820c-4936-a60f-c204944a28e5`                          |
| Live SQLite                              | Read-only `quick_check`: **ok**; `user_version=3`                                                        | [`database-schema.json`](evidence/checkpoint-0/database-schema.json)                                                                           |
| Source/definition preservation           | **82 protected files unchanged**, none missing                                                           | [`preservation-check.json`](evidence/checkpoint-0/preservation-check.json), [before hashes](evidence/checkpoint-0/protected-files.before.json) |
| Live configuration/history               | Registry hash and captured task metadata unchanged; task count **49 → 49**; chat message count unchanged | Same preservation report; [`live-before.json`](evidence/checkpoint-0/live-before.json)                                                         |
| Service exposure                         | Studio/worker healthy; only `127.0.0.1:4310` published; worker private                                   | Live Compose inspection; [`preservation-check.json`](evidence/checkpoint-0/preservation-check.json)                                            |

The browser classifications add their ordinary proposal/event records. The fresh
Godot check adds a new validation report and isolated snapshot. No coding task was
queued, no existing task was cancelled, no service was restarted, and no cloud
inference, model download, production access or dependency installation occurred.

The full 14-case browser suite includes additive coding and instance/import
mutations, so it was deliberately not repeated for this preservation checkpoint.
Its prior results and real task IDs are retained in
[departments-live-verification.json](../diagnostics/departments-live-verification.json)
and [the extension report](../DEPARTMENTS_STATUS.md). Do not relabel that historical
full run as a fresh 14-case pass: it needed a targeted rerun after a 200-second
browser deadline expired while the application task continued successfully.

## Actual stack and running environment

| Component | Inspected state                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Host      | macOS arm64, Apple M1 Pro, 16 GiB physical memory, eight logical CPU cores                                                            |
| Node/npm  | Host Node 26.10.0 / npm 11.19.1; Docker runtime targets Node 24                                                                       |
| UI        | React/React DOM 19.3.1, TypeScript 5.9.3, Vite 7.3.8, Lucide 0.468.0; existing dark/purple CSS + interactive SVG World                |
| API       | Express 5.3.0, Zod 4.6.7, built-in `node:sqlite`, SSE; no alternate framework                                                         |
| Tests     | Vitest 5.1.0, Playwright 1.65.1; real Git/subprocess/SQLite checks and explicitly test-only provider fixtures                         |
| Docker    | CLI 29.8.1; `studio` API/UI and private `worker`; named `studio-data` volume                                                          |
| Ollama    | Native 0.40.16; online; discovers `qwen3.5:4b`, `qwen3.5-16k:latest`, `qwen3:8b`                                                      |
| OpenCode  | Active Docker adapter pins **1.19.5**; native CLI is **2.3.0**, a different schema, not the active coding executor                    |
| Godot     | Native **4.7.2.stable.official.ed1daf0bf**; authenticated loopback bridge on 4313; isolated recovery-mode editor import, not gameplay |
| Cloud     | Disabled; prepared Codex handoff only, no verified execution adapter                                                                  |
| Git       | Studio repository has **no `.git`**; `git status` reports “not a git repository.” Sandbox checkpoint repositories are separate        |

The first native OpenCode `--version` attempt could not open its ordinary log
under the managed filesystem restrictions. Repeating metadata-only inspection
with XDG directories under `/tmp/zarduk-v3-001-host/` verified v2.3.0 without
changing the user's global configuration. `sysctl` hardware access was restricted;
native `node:os` supplied CPU/memory data instead. These are inspection limitations,
not reasons to replace the working Docker adapter.

Evidence: [`environment.json`](evidence/checkpoint-0/environment.json),
[`versions.json`](evidence/checkpoint-0/versions.json),
[`compose.yaml`](../../compose.yaml), [`compose.room.yaml`](../../compose.room.yaml),
[`Dockerfile`](../../Dockerfile), [configuration](../../apps/server/src/config.ts).
Docker memory/CPU readings describe the VM/process, not host GPU utilization.

## Capability matrix

| Capability                                                                               | Status                       | Implementation and evidence                                                                                                                                                                                                            | Gap relative to the roadmap                                                                                                                       |
| ---------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing dashboard, navigation, responsive layout                                        | Verified working             | [UI](../../apps/web/src/main.tsx), fresh nine-case browser run and saved screenshots                                                                                                                                                   | Preserve; no redesign needed                                                                                                                      |
| Two departments, custom-room configuration, separate chat/workspace context              | Verified working             | [Registry](../../apps/server/src/organization.ts), [organization API](../../apps/server/src/organization-api.ts), [department tests](../../tests/organization.test.ts) and fresh room-switch checks                                    | Currently single-owner semantics; scoped principals are absent                                                                                    |
| Canonical Game Dev roles and `room_*` aliases                                            | Verified working             | [Role registry](../../packages/shared/src/devs.ts), [project discovery](../../apps/server/src/agents.ts), [migration tests](../../tests/v3-orchestration.test.ts); unchanged AGENTS/TOML hashes                                        | Infrastructure canonical role names differ from backlog; see migration decisions                                                                  |
| Reusable templates, multiple instances, configuration, disable/archive/history           | Verified working             | [Schemas](../../packages/shared/src/organization.ts), [instance API](../../apps/server/src/organization-api.ts), 15 organization tests                                                                                                 | Relationships and permissions are JSON/service-validated, not a complete migrated domain model                                                    |
| Searchable skills, dependency/compatibility checks, presets and drag/drop                | Verified working             | [Skill drawer](../../apps/web/src/organization.tsx), [compatibility](../../packages/shared/src/context.ts), [tests](../../tests/organization.test.ts); fresh narrow-screen drawer check                                                | Assignment does not grant tools; sensitive integrations remain unavailable                                                                        |
| Selective Agency profiles, provenance/license, immutable imported versions               | Verified working             | [Importer](../../apps/server/src/agency.ts), [license notice](../third-party/agency-agents-LICENSE.txt), current imported DevOps Automator metadata in live evidence                                                                   | Narrow Agency metadata parser is not a general Studio `agent.md` editor/parser                                                                    |
| Direct local router and reviewed task decomposition                                      | Partially working            | [Router](../../apps/server/src/router.ts), [plans](../../apps/server/src/plans.ts); fresh actual LOCAL/CLOUD routing; unit DAG/repair tests                                                                                            | No typed uncertainty or deterministic local fallback when inference fails; no authenticated agent delegation                                      |
| Persistent queue, DAG, priorities, bounded manual retries, cancellation, SSE             | Partially working            | [Task manager](../../apps/server/src/tasks.ts), [state machine](../../packages/shared/src/types.ts), [45-test log](evidence/checkpoint-0/native-check.log), prior real recovery evidence                                               | Global single writer; no general mutation idempotency keys, actor audit, delegation-depth policy or exponential retry backoff                     |
| Local OpenCode execution and cancellation                                                | Verified working             | [Private worker](../../apps/server/src/worker.ts), [process adapter](../../apps/server/src/process.ts); current completed task `652f00fc-ed2e-4213-ad28-cf3d17d78f80` has exit 0 and actual changes; earlier real cancellation reports | Not rerun as a coding job here; latency remains variable and must not be attributed to context size without measurements                          |
| Ollama streaming manager chat                                                            | Verified working             | [Chat routes](../../apps/server/src/app.ts), persisted real messages and prior execution evidence; provider health refreshed                                                                                                           | Fresh chat generation was not rerun; manager inference shares the single lease                                                                    |
| Godot validation and linked QA                                                           | Retired from current runtime | [Bridge](../../scripts/host-bridge.mjs), [task validation](../../apps/server/src/tasks.ts), fresh native report and existing linked completed QA tasks                                                                                 | Import/parse scope only; not full game regression/playthrough                                                                                     |
| Git dirty-state preservation, checkpoint refs, actual diffs/review                       | Verified working             | [Checkpoints](../../apps/server/src/checkpoints.ts), [diffs](../../apps/server/src/diffs.ts), [Git tests](../../tests/specialists-checkpoints.test.ts), prior real task checkpoint/diff                                                | Review is after execution; no general staging/apply/rollback UI; studio root itself is not a Git repository                                       |
| Cloud/risk approvals and secret/remote-operation guards                                  | Partially working            | [Cloud guard](../../apps/server/src/cloud.ts), task approval routes, [secret handling](../../packages/shared/src/secrets.ts), current pending cloud task has no PID/start                                                              | Task fields and event messages, not central scoped approval/audit records with principals                                                         |
| Actual hosted Codex execution                                                            | Blocked                      | `prepared_handoff`, `executionVerified=false`, health `cloud.status=disabled`                                                                                                                                                          | Provider adapter/configuration and a separately authorized execution test are required                                                            |
| Shared resource admission and task usage counters                                        | Partially working            | [Resource scheduler](../../apps/server/src/scheduler.ts), [usage endpoint](../../apps/server/src/organization-api.ts), memory/tool capability tests                                                                                    | One local lease; estimates/budget are not host free-memory measurement; no general room quotas, billing totals or chat/planning usage aggregation |
| Time-based delayed/recurring jobs                                                        | Planned                      | No schedule schema, dispatcher, timezone/missed-run policy or schedule routes found                                                                                                                                                    | Resource admission is not calendar scheduling                                                                                                     |
| Agent Markdown proposals, editor/diff/approval/version rollback                          | Partially working            | [Revision service](../../apps/server/src/instructions.ts), [editor](../../apps/web/src/instructions.tsx), [tests](../../tests/instructions.test.ts); owner UI review/version/rollback works                                            | Local owner interface only; scoped agent principals/proposals and centralized authorization remain pending                                        |
| Versioned Core API, scoped authentication, agent principals                              | Partially working            | [55-route inventory](evidence/checkpoint-0/route-inventory.json); existing `/api/*`, validation, localhost/origin protections and workspace policies                                                                                   | No `/api/v1/*` contract, principal/token scopes or centrally authorized cross-room calls                                                          |
| Migration ledger and complete constrained domain relationships                           | Partially working            | [Store](../../apps/server/src/store.ts), eight live tables, JSON migration backup, `quick_check=ok`                                                                                                                                    | No migration ledger/down strategy; constructor sets version 3; live tables have no declared foreign keys                                          |
| Knowledge collections, ACL ingestion, reindex/delete, FTS/vector retrieval and citations | Planned                      | No knowledge tables, FTS index, knowledge routes or parsers found                                                                                                                                                                      | V3-040/041/042 must start with central authorization, bounded local ingestion and cited FTS retrieval                                             |
| MCP adapter sharing Core policy/services                                                 | Planned                      | No MCP server, tool registration or transport in current manifests/source                                                                                                                                                              | Do not add a parallel queue/policy database; depends on Core and authorized knowledge search                                                      |
| Multi-room pixel World, inspectors, live character/server effects                        | Verified working             | [World](../../apps/web/src/studio-world.tsx), [state mapping](../../packages/shared/src/world-state.ts), fresh screenshots/keyboard/reduced-motion checks                                                                              | Uses compact shared geometry; keep same Core state when authenticated services are introduced                                                     |
| SSH, Terraform apply, Kubernetes/network mutation, production/secret access              | Blocked                      | Sensitive grants rejected; constrained worker has no such adapters/credentials                                                                                                                                                         | Not operational and not authorized by a skill or profile                                                                                          |
| Image/audio generation                                                                   | Blocked                      | UI explicitly reports unavailable; no configured generation provider                                                                                                                                                                   | Existing Art/Audio roles support code/asset integration only                                                                                      |

## Ticket ledger against authoritative backlog

| Ticket | Baseline status                             | Reuse / acceptance work still needed                                                                                                                   |
| ------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| V3-001 | Verified working — **completed**            | Inventory, capability matrix, new tests/evidence and preservation check delivered                                                                      |
| V3-002 | Partially working — **next**                | Define complete domain entities; consistent backup/restore first, versioned migrations, constraints/referential integrity and documented rollback      |
| V3-010 | Partially working                           | Keep existing game aliases; add backlog Infrastructure canonical role aliases and a validated Studio Markdown schema                                   |
| V3-011 | Partially working                           | Existing lifecycle works; reconcile template versions and permissions references with V3-002, retaining IDs/history                                    |
| V3-012 | Partially working                           | Owner Markdown editor/review/history/rollback tested; scoped agent proposal identities and foundation authorization remain pending                     |
| V3-013 | Verified working behavior                   | Preserve existing skill drawer/compatibility; revalidate assignments after domain/Core migration                                                       |
| V3-014 | Verified working behavior                   | Preserve selective Agency importer/provenance; no whole-repository installation                                                                        |
| V3-020 | Partially working                           | Versioned endpoints, authenticated principals/scoped tokens, error contract, actor audit and general idempotency                                       |
| V3-021 | Partially working                           | Reuse durable queue/SSE; add missing central policy/idempotency/delegation and backoff requirements                                                    |
| V3-022 | Partially working                           | Reuse direct router/plans; add explicit fallback/uncertainty and new-Core delegation; refresh diagnostic benchmarks when changing inference settings   |
| V3-023 | Planned                                     | Persistent immediate/delayed/recurring schedules, timezone/missed-run policy, pause/resume, once-only dispatch and delegation-depth limits             |
| V3-024 | Partially working                           | Reuse existing guards; move decisions/grants/audit into shared principal-aware policy services                                                         |
| V3-030 | Partially working against full ticket       | Local execution/diagnostics already real; revalidate through scoped Core and preserve evidence-based stall investigation                               |
| V3-031 | Verified working behavior                   | Keep isolated Godot QA and Git/diff safeguards; no gameplay or auto-rollback claim                                                                     |
| V3-032 | Blocked                                     | Real Codex execution unconfigured/unverified; explicit approval required for a live hosted test                                                        |
| V3-033 | Partially working                           | Preserve global lease/admission/counters; add budget/fairness/accounting requirements without invented metrics                                         |
| V3-040 | Planned                                     | Collections, safe ingestion/chunks, ACL metadata, dedup, delete/reindex and provenance                                                                 |
| V3-041 | Planned                                     | ACL-filtered FTS, citations and measured retrieval quality/latency; optional embeddings only if justified                                              |
| V3-042 | Planned                                     | Knowledge management UI and authorized agent retrieval tool                                                                                            |
| V3-050 | Planned                                     | Least-privilege MCP adapter over the same Core, after prerequisites                                                                                    |
| V3-060 | Partially working against Core prerequisite | Existing department/workspace switcher works; bind it to versioned scoped Core without interrupting tasks                                              |
| V3-061 | Verified working behavior                   | Preserve current interactive SVG office/server scene; no flattening/rewrite                                                                            |
| V3-062 | Verified working behavior                   | Preserve event-driven movement, real approvals/statuses and API skill assignments; revalidate after Core changes                                       |
| V3-070 | Partially working                           | Existing 45 tests plus browser/recovery evidence; add new principal, knowledge injection/ACL, scheduling and MCP parity tests as those services arrive |
| V3-071 | Partially working                           | Existing setup/operator docs and this status; add tested migration backups/restore and new service/API operator procedures                             |

## Findings to resolve before major architecture changes

1. **Roles and stable identities:** current Infrastructure instances/roles use
   `infra_manager`, `infra_devops`, `infra_network`, `infra_security`, `infra_sre`,
   `infra_platform`, `infra_architect`. The backlog instead specifies canonical
   `dev_manager`, `dev_devops`, `dev_network`, `dev_security`, `dev_sre`,
   `dev_platform`, `dev_infra_architect`. Add role aliases/migrations; do not rename
   existing stable instance IDs, delete task records or overwrite project files.
2. **Definition storage:** templates/skills carry version strings and imported
   content hashes, but no first-class reviewed revision/rollback history. Instances
   bind a template ID and snapshot version at execution. Preserve these records
   while introducing durable version relationships.
3. **Authority boundary:** current HTTP API is a trusted localhost owner interface,
   not an authenticated multi-agent API. Host/origin filtering is useful but is
   not agent authorization. Keep untrusted clients disconnected until V3-020/024
   enforce scopes on the same services used by the UI.
4. **Migration safety:** the schema inventory is **not a restorable database backup**.
   Before V3-002, create a consistent backup and prove restoration to a temporary
   database; design forward migrations and documented rollback preserving all
   eight tables, ordered events, pending approvals, IDs and JSON metadata.
5. **Dependency order:** recommended Checkpoint 1 lists V3-024, but its declared
   dependencies include V3-021, listed under Checkpoint 2. Honor the `Depends`
   edges: `001 → 002`, then `010` and `020`, then `011`/`021`, before `024`.
   Do not skip V3-021 to satisfy the summary checkpoint grouping.
6. **Readiness labels:** cloud handoff is not cloud execution; resource admission
   is not scheduled work; imports are not definition revision approval; existing
   SQLite durability is not the completed constrained domain schema.

## Reproduce this checkpoint

From the repository, with the existing services running:

```sh
npm run check

# Save screenshots in a separate baseline directory, preserving earlier captures.
docker compose -f compose.yaml -f compose.room.yaml --profile test run --no-deps --rm \
  -v "$PWD/docs/v3/evidence/checkpoint-0/browser:/app/test-results" \
  e2e npx playwright test \
  --grep 'real Qwen|dashboard connects|responsive layout|Studio World exposes|World remains|department rooms show|department and skill controls'

npm run format:check
```

This managed environment used `DOCKER_CONFIG=/tmp/zarduk-docker` and
`DOCKER_HOST=unix:///Users/him/.docker/run/docker.sock` to reach installed Docker
Desktop without using the protected ordinary Docker CLI configuration. Normal
operator terminals can use their configured Docker context. No Docker image
rebuild or dependency installation was necessary for these browser checks.

Standalone native QA procedure: submit `{"projectId":"sandbox"}` to
`POST /api/validations`, then inspect the matching ID returned by
`GET /api/validations`. This creates an isolated report/snapshot, not a coding
task or a gameplay run. See the saved report for the actual executable/arguments.

## Session handoff

```text
Completed ticket IDs: V3-001 (Checkpoint 0)
Files changed: docs/v3/*, PROGRESS.md, README.md, .prettierignore
Tests run/results: 45 unit/integration + production build pass; 9 live browser checks pass; native Godot exit 0; SQLite quick_check ok
Verified working: existing dashboard/World, two rooms/14 enabled agents, local routing, current adapters/health; detailed evidence above
Blocked/incomplete: cloud execution; scoped Core auth/API; formal migrations; definition revisions; timed scheduling; knowledge/RAG; MCP
Safety approvals needed: none for completed baseline; no approval requested or cloud/sensitive execution performed
Next ticket: V3-002, then declared dependency order; preserve existing UI and IDs
Resume: read this file and PROGRESS.md; implement V3-002 using its backup/migration/relationship acceptance checks
Startup: npm run host:bridge (if not already running), then docker compose -f compose.yaml -f compose.room.yaml up -d
```
