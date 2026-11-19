# Current work — persistent Studio handoff and owner review, 2026-11-17

- A new graphics intake failed because the Evidence Collector's plan summary
  exceeded 600 characters. Removed the short per-field limits and raised the
  plan budget to 8,192 output tokens and 64,000 characters total, with 80,000
  characters for the reviewed OpenCode handoff. Detailed plan formatting is
  retained in Tasks and World. A pre-execution retry uses the saved specialist
  assignment and goes through fresh plan review. The plan asks QA to describe
  evidence and acceptance checks for a designer handoff when requested.
- Added per-manager Codex routing selection in Studio World. Selecting it saves
  a preference. New Studio requests pause for approval before sending the
  request and candidate profiles to the subscription model. The normal manager
  policy is still the default. Specialist planning remains local and execution
  requires separate approval. API/team tests cover both approval gates, rejection
  of a stale model and a plan over 16,000 characters delivered in full.
- Deployed both healthy Docker services. 123 automated tests, the production build
  and five focused browser checks passed. The live OpenCode connection reports
  GPT-6.2 Sol. Only local preparation was retried for the graphics request:
  `9609d20e-92e7-4e6d-b363-6fdba0832bad` is assigned to Evidence Collector and awaits
  execution approval with a QA-to-designer handoff plan. The 140 prior task records
  were preserved. Paid manager inference was tested with a mock and was not invoked
  against the subscription. The original Shader Developer log remains historical.

- The owner-approved Godot Shader Developer session did run on `openai/gpt-6.2-sol`.
  It ended with zero changed files, asking for duplicate approval and a profile
  handoff workflow. The stored execution prompt still said to wait for approval.
  OpenCode now receives the recorded execution phase explicitly. Owner request,
  reviewed plan and specialist profile are labeled separately. Both preparation
  and execution treat profile-only templates and staffing as guidance. Existing
  plans are reformatted at execution, and the original task result stays in history.
  123 automated tests and the production build passed, including the old saved
  plan handoff regression. Rebuilt and deployed the studio and worker containers.
  Verified the live GPT-6.2 Sol connection and all 139 task records across the
  restart. The owner's cloud task was not rerun.

- The live OpenCode connection now resolves `openai/gpt-6.2-sol` as the Codex
  default through the existing newest-standard-Sol selector. The recovered tasks
  resolve that default on approval. Updated README and two focused suites (9
  tests passed), including the model sent to the mocked worker after approval.

- Fixed missing Tasks: Studio now POSTs /studio/requests, saving a durable Draft
  before PM inference. Same ID follows assignment, local specialist preparation,
  approval and execution. /org/route remains compatible for standalone consumers.
- Added idempotent request UUID/fingerprint, persistent FIFO, bounded explicit retries,
  abortable cancellation, restart interruption reporting and shared inference lease.
  Queued preparation waits for offline Ollama using inventory checks, not inference
  retries. Owner review is required for local execution too; cloud/checkpoint gates
  remain intact. Full saved specialist instructions guide tool-free local preparation.
- Plans, phase labels, actual preparation tokens and errors now appear in Tasks and
  World inspector. Active preparation animates the assigned agent at native Ollama.
  Submitted mode/workspace are frozen; navigation/reload no longer loses the task.
- 122 automated tests + production build passed; deployed studio image with worker
  untouched. Docker and Ollama were initially stopped; owner started both. Shared
  default remains qwen3.5-16k:latest. No hosted execution was invoked.
- Recovered ONLY the two reported Godot proposals, reusing their saved assignments:
  77085484-9a19-42bd-ba3e-4fe4929b8f33 (Evidence Collector) and
  43699fec-1ca7-4d2e-b917-f8806ecede6e (Godot Shader Developer).
  Both have real native16k plans, state awaiting_approval, no execution/session.
  Do not approve or run them on the owner's behalf.
- Real separate read-only local smoke passed: durable submit→PM→specialist plan→
  explicit test approval→OpenCode session→completed. Task65958fea-29e7-41e8-8155-85ae912dd92d,
  preparation20s, execution15s; native16k. Test task hidden, its2 agents archived and
  temporary room disabled. Evidence docs/v3/evidence/studio-intake/local-execution.json.
- Final13 focused browser checks pass, including actual recovered plan visibility in
  Tasks and World after reload. Fixed a real overlap: cloud-waiting agents now have
  separate terminal places; overflow waits at own desks. Kept initial failure evidence.
  Compact-history check now uses a browser-only fixture instead of requiring an owner
  completed record. Initial model-picker failures were Ollama offline, now pass.
- Forced API recreation retained both recovered tasks/plans byte-for-byte, still
  awaiting approval with no session/start. All126 baseline tasks and170 baseline
  agent records remain unchanged. Only own fixtures archived/hidden. Worker untouched.
- README and implementation-status updated. Evidence in docs/v3/evidence/studio-intake.
  Free hosted manager remains rate limited; owner-authorized native fallback worked.
  Cloud execution was not tested or invoked. No game/workspace files changed.
  Restart during active preparation fails visibly and requires explicit retry; queued
  preparation resumes. Standalone routing/manual task APIs retain existing behavior.

# Current work — shared Ollama model selector, 2026-11-17

- User additionally requests a shared Ollama dropdown and explicitly selects
  qwen3.5-16k:latest (already installed). Header, Connectors and Ollama inspector
  now share the discovered-model picker. It changes future defaults only; no pulls,
  no task starts, no cancellation of active work or explicit per-agent preferences.
- New /api/ollama/model validates native installed tags, synchronizes worker private
  settings + API runtime/default persistence. Both manager fallback and local coding
  defaults are updated. Startup restores before queue recovery; instance preferences
  and frozen task models remain untouched. Room PM chat/planning defaults use the
  shared model when no explicit instance model is set.
- Added tests for selection/reopen, worker failure, unknown model/extra fields,
  original task bytes and explicit agent preferences. Native manager preserves a
  model's configured16k minimum context; full room profiles can require a larger
  bounded context, never silently truncated. 113 automated tests + build passed.
- Worker restart exposed EACCES reading private manager.json while still root with
  DAC override dropped. Fixed by restoring private preference read AFTER the existing
  drop to service UID1000. No permissions loosened, credentials or files changed.
  Rebuilt worker and restored healthy dashboard. This is an observed/fixed regression.
- Applied shared selection through real API: health, coding default and worker manager
  fallback all report qwen3.5-16k:latest; fallback policy remains true. Evidence:
  docs/v3/evidence/local-model/selected.json. Real General Workspace routing via16k
  fallback passed in18.386s (HTTP200, actual ollama/qwen3.5-16k:latest). All6 final
  browser checks pass (shared/agent pickers, persistence, Cloud/Auto and mobile).
  Forced recreation of worker+API retained the16k selection, fallback flag, OAuth
  connection, Sol and original free quota. Both services healthy at127.0.0.1:4310.
  All126 baseline task records and original agent records unchanged. No coding/cloud
  jobs were launched. Logs, screenshots and verification JSON saved in the directory.
- Earlier fallback work below: actual full owner Godot room (now10 agents) returned
  ollama/qwen3.5:4b in132.97s, task count126 unchanged. Initial90s timeout retained.
  Full conversation roles preserved; 3min local/4min total bounds. No paid fallback.
  109-test prior suite passed. UI10passed+1transient readonly ECONNRESET; isolated
  rerun3passed incl the failed read and model picker. Saved free model/quota unchanged.
- Never retry/launch owner cloud tasks. Only local synthetic routing requests are
  authorized for these checks. Do not reset the owner-added agent or game workspace.

# Current work — authorized local manager fallback and World model dropdown, 2026-11-17

- User explicitly requests Ollama fallback when free PM is rate limited; this
  overrides earlier no-local-substitution policy. Preserve hosted cooldown and
  original free selection. No paid or alternative-free fallback is authorized.
- Added opt-in persisted managerLocalFallback flag (Connectors checkbox). Enabled
  via owner-authorized /api/opencode/manager localFallback=true on this installation.
  Cached quota bypasses hosted inference entirely; new429 gets one local attempt.
  Other errors remain errors; missing/offline local fallback fails honestly.
- Lightweight local management uses native Ollama API with think=false, structured
  schema, actual usage and full instructions, dynamically sized context capped64k
  and advertised model capacity. Preserve message roles rather than quoted JSON.
  Local request bounded3min, whole manager request4min including free attempt;
  abort propagates through worker to Ollama. Coding still executes through OpenCode.
- Initial direct4k synthetic classification passed in5.7s on Qwen3.5:4b. Model reports
  262k context. Full Godot room (owner has added another Technical Artist and chosen
  a project; retain all customizations) timed out at90s, with126 tasks unchanged.
  Native model was GPU-loaded5.1GB/45k context, host free memory26%. No OOM observed.
  Preserve initial timeout evidence. Current code preserves original conversation
  roles, avoids quoted/doubled messages and allows bounded3min cold inference.
  Rebuild/real verification pending; do not claim large-room routing passes yet.
- World agent inspector now has model dropdown: installed Ollama models or actual
  standard Codex/Sol connection. Only preferences change, future task snapshots;
  permissions, tool and history retained. Manager label clearly denotes local/fallback
  model; free manager remains configured in Connectors. Header/policy/cloud approval
  remain authoritative; changing selection starts no task.
- 109 automated tests + build pass. First UI run10passed/1failed solely because owner
  has10 Godot agents rather than fixed9. Test now follows current configured team;
  original9-agent preset/coordinator contract remains unit-tested. No roster reset.
- Initial worker restart temporarily reported disconnected while integration loaded;
  read-only metadata then confirmed existing OAuth and Sol intact. No sign-in or
  credential changes performed. Evidence docs/v3/evidence/manager-fallback.

# Current work — individual failed task deletion, 2026-11-17

- Additional owner request: failed Project Shepherd task cannot be removed. Current
  infra_manager failed records are already soft-cleared, but World ignored cleared
  task IDs and therefore kept the manager failed. Root cause found without executing
  or altering those tasks.
- Added per-terminal-task trash button in task list, Delete task in details and
  World inspector. Uses existing reversible history clear; records/logs/dependencies
  stay intact. Restore history also available while other visible history remains.
- World task-derived status/board now excludes owner-cleared terminal tasks. Pending
  or active tasks cannot be deleted through these controls; cancel first.
- 103 automated tests + build pass after this change. Three browser fixture tests
  cover row, details and World deletion, failed→idle, pending retention and untouched
  real records. All8 final browser checks passed, including creation/Godot/mobile and
  reversible real history clear. API deployed healthy; worker unchanged. Evidence:
  docs/v3/evidence/task-delete and docs/v3/evidence/studio-create. All122 baseline task
  records and previous agent records unchanged; no paid/model tasks executed by tests.
- Studio creation/Godot team completed below. No model or cloud execution authorized
  or started for these UI changes. Keep progress/evidence updated.

# Current work — studio creation and Godot team, 2026-11-17

- Owner requested a Godot game-development studio, then asked how to add another
  studio. Existing create-room form was buried in Connectors advanced settings.
- Added header + New studio dialog: name, authorized workspace, empty/Godot team,
  explicit opt-in to project tools. Focus/keyboard/Escape controls and scoped errors.
  Selects the new studio; existing background tasks and rooms are untouched.
- New /api/org/studios helper creates room/team atomically; idempotent UUID, duplicate
  name/authorized project/source checks, explicit editing consent. Uses locally
  imported MIT profiles; no downloads/scripts/inference or tasks started.
- Godot preset: Project Shepherd coordinator, Game Designer, Godot Gameplay Scripter,
  Level Designer, Technical Artist, UI Designer, Godot Shader Developer, Game Audio
  Engineer and Evidence Collector (QA). Full profile Markdown/source/MIT preserved in
  per-studio versions, correct coordinator identity and role specialties.
- Created owner room Godot Game Studio (room_7fc421a50a6244edb0a3b91a521c4d41), 9 agents.
  Initial workspace is the existing Workspace, restricted until owner explicitly
  selects Project tools. Use header Open project folder to choose actual game source.
  Old archived game room/engine integrations remain archived. No source files touched.
- Fixed custom-team hashed desk collisions: use unused office desks, then overflow
  row. Nine new team instances now have separate positions; original teams retain
  their desks. All agent identities and existing instruction/provider settings kept.
- 103 automated tests + production build pass; Docker API image built/deployed with
  worker untouched after verifying no active/queued work. Seven browser checks passed; final spacing rerun
  passed3 creation/Godot/mobile checks. No existing task or agent records changed.
  Evidence directory docs/v3/evidence/studio-create. README has creation steps.
- No Godot engine, model, image/audio provider installation or cloud execution was
  requested or performed. The earlier free-manager429 is unchanged; do not retry.

# Current work — two shared servers and Cloud selector, 2026-11-17

- User wants the World server room to match actual infrastructure: Ollama plus one
  OpenCode station hosting the Codex connection and free manager. Implemented two
  clickable SVG racks, local selected-model card, real Codex connection and free
  manager status/model, including the existing provider rate limit.
- Header reads Auto / Ollama / Cloud. Existing stored/API executionMode=codex is
  retained for compatibility; approval and task routing behavior are unchanged.
- OpenCode inspector is a compact read-only view of backend/version, Codex sign-in,
  actual Sol model, cloud enablement, manager model/rate-limit and active tasks.
  Removed obsolete separate Codex rack and claims that OpenCode is local-only or
  workspace edits require manual handoff. Ollama inspector retains discovered
  installed/loaded models, context/memory only when reported.
- World reads /api/opencode metadata every15s, clears stale connection data on
  errors and recovers without navigation. A disabled legacy backend is reported as
  unavailable instead of assuming current gateway fields exist. No inference calls.
- Local and hosted tasks executing through OpenCode now share its actual station
  destination; direct Ollama and manager activity target their correct stations.
  No access, model, provider, account or approval settings changed.
- 99 automated tests + build pass. Seven first-pass browser checks passed, including
  actual connection/model metadata, mobile, Cloud mode persistence, approval
  rejection and a simulated HTTP outage with actual reconnect. Final rerun: all
  8 browser checks pass, including disabled-backend handling. Deployed and healthy
  at127.0.0.1:4310. Screenshots visually reviewed; evidence in docs/v3/evidence/server-room.
  All119 baseline task records and pre-existing agent records unchanged. A separate
  approved infra_manager cloud task appeared during verification; preserved, never
  retried or changed by this work. No UI test approved or executed model work.
- README updated. No agent jobs or cloud requests authorized or needed for this UI
  work. Preserve the known free manager429; do not attempt paid/fallback inference.

# Current work — Agency Agents team upgrade applied, 2026-11-17

This section supersedes the historical entries below.

- User requested the Zarduk-built-in team replaced with the richer GitHub profiles.
  All 10 active instances upgraded in SQLite and deployed at 127.0.0.1:4310.
- Both managers → Project Shepherd; General Workspace → Senior Developer and Code
  Reviewer; Infrastructure → DevOps Automator, Network Engineer, Security Architect,
  SRE, Platform Engineer, Software Architect. Full source Markdown retained with
  MIT/commit/path/hash attribution, plus selected-project runtime/coordinator notes.
- Stable instance IDs, manager coordinator identity, room/workspace, enabled status,
  permissions, preferred providers/models and executor unchanged. Existing custom
  extra skills retained; inherited short built-in skills replaced. No new access.
- Old built-in templates retired only when unused; historical instruction bodies
  and frozen task assignments retained. Versioned per-instance forks keep future
  editing independent. Preview/apply API is atomic, idempotent, validates expected
  template IDs/source and refuses changes during active manager/agent execution.
- Live registry returns all 10 full saved profiles and unchanged access settings.
  API restart retained every replacement. All 117 baseline task assignments unchanged.
  Two tasks completed at11:40 UTC between the first11:38 snapshot and the11:52
  profile switch; these earlier state changes are documented separately in evidence.
  Profile migration starts no task and performs no inference or external import.
- Editor rollback uncovered and fixed whitespace trimming: reviewed rollback now
  restores exact Markdown, including leading/trailing whitespace. Whitespace-only
  input stays invalid. Unit regression strengthened; browser editor workflow passes.
- 99 automated tests + production build and focused formatting pass. Current browser
  rerun covers room teams, World desktop/mobile, approval rejection, instruction
  review/rollback, connector metadata and original folder picker without inference.
  All 7 focused browser checks pass; no model jobs needed for this change.
- Evidence: docs/v3/evidence/agent-profile-upgrade/ (mapping, attribution, live
  registry, preservation and test logs). README and library guide updated.
- Existing external limitation unchanged: configured DeepSeek free manager observed
  provider429 until 18Nov2026 00:00UTC. Do not retry/evasive-fallback or initiate paid
  Codex tests automatically. Owner must approve actual hosted execution separately.

# Current state — room Markdown manager and project tools deployed, 2026-11-17

This section supersedes historical entries below.

- Owner wants a free OpenCode PM to read current room agent.md files, delegate to
  Codex specialists, and execute normally in the project selected in the header.
- DEPLOYED: Workspace dropdown → **Open project folder…** browses the actual mounted
  repository parent (default /Users/him/Documents/Repo). Folder is used in place,
  no copying. Header **Project tools / Restricted tools** selects room policy.
  Both owner rooms (studio/infra) are enabled for project tools as requested.
- Project tools grants writable project + normal shell + general public web in the
  Linux OpenCode worker. New and cloned agents inherit the room policy; specialists
  default to cloud, per-agent preferences remain configurable. Agent configuration
  has a matching tools selector. This is trusted execution with container authority,
  not an OS sandbox; no host home/SSH mounts or Docker socket. Current profile cannot
  be called read-only while permitting arbitrary shell; validation enforces that.
- Free PM is **deepseek-v4.1-flash-free**, discovered zero-cost catalog entry. It
  receives FULL saved room template Markdown, selected workspace, skills/capability
  metadata, and chooses a specialist (coordinator excluded as execution target).
  Normal routing is room-only; cross-department is explicit. Reviewed profile hashes
  and character counts are saved; UI has collapsed Instructions reviewed details.
- Full effective specialist instructions retained to 200k chars in Project tools;
  manager profile cap320k produces explicit error instead of silent truncation.
  Restricted old snapshots retain18k. No AGENTS.md overwrite occurred. Project-mode
  agents can read project AGENTS.md (old deny was caught and fixed in real UI test).
- Provider limitation: actual DeepSeek free call returned **429**, reset
  **2026-11-18 00:00 UTC / 01:00 Berlin**. No implicit local, different-free or paid
  fallback; cooldown persists across restarts/model changes. Live free delegation
  cannot succeed until provider permits it. No evasion/retry; no paid tests started.
- Actual local-only OpenCode task 2ce5e728-e625-40cc-95a3-671a9c7402ec ran shell in
  selected owned test project, HTTPS example.com returned200, generated art/check.svg
  - proof.json, real tokens and Git checkpoint/files captured. Script:
    scripts/verify-project-tools.mjs. Its folder/agent/room/picker registration cleaned
    up; task is soft-hidden, records retained. Existing owner files untouched.
- Dynamic worker-owned project catalog persists before API queue recovery. Scope key
  prevents old project IDs rebinding when PROJECTS_ROOT changes. Symlink/traversal
  guards, serialized register/archive, atomic writes. Archive preserves source files
  and history, refuses active work/rooms/base workspace. Actual forced recreation
  verified registration, ChatGPT sign-in, Sol selection and manager selection intact.
- All **99 pre-deployment task JSON records unchanged**. Existing/old retries keep
  frozen permissions/project; create a fresh task to use new access. Cloud work still
  needs per-task approval. Writable tasks create checkpoints; manual task dialog now
  includes checkpoint consent. Shell/build environment is Docker Linux, no Mac tools.
- Project file review tracks symlink values without reading targets; snapshot limits
  produce explicit unavailable-diff logs rather than blocking trusted execution.
  Restricted preflight still fails closed; old failure path regression preserved.
- **95 automated tests + build pass**, focused formatting passes. **24 distinct UI
  checks pass**, **2 live-manager checks skipped** due actual free quota: broad run
  23 passed, one readonly-background fixture corrected to explicit restricted scope
  and passed36.2s; final5 checks passed20.8s after last UI build. Folder-picker
  selection/reload, room inheritance, World approvals, history, branding, mobile,
  templates/skills and actual local background queue included. Missing old hidden
  history fixtures fixed without restoring owner-cleared history.
- README has workflow/setup: npm run docker:up → header Open project folder →
  Project tools → add art/UX/etc to current room → submit/review/approve Codex.
  PROJECTS_ROOT defaults ..; change env + recreate only to browse another library.
  Raster image/audio generation still needs a configured provider; SVG/code assets
  and project tools work. Imported profiles alone do not add those providers.
- Both services healthy at127.0.0.1:4310. Evidence:
  docs/v3/evidence/project-flow/ (tests, free429, real shell/HTTPS/SVG, screenshots,
  restart and preservation). No model downloads or major dependencies installed.
- Remaining external check: after free quota clears, verify a real free-manager
  routing response, then an OWNER-approved Codex project task. Do not start paid
  tasks automatically, revive old work or repeat native Codex sandbox investigations.

# Current fix — standard Sol subscription selection, 2026-11-16

- Owner completed OpenCode ChatGPT sign-in and approved Docker news task
  cc70e7d8-2b77-498a-b2a4-19a571b9294a / session
  ses_e19cb4a8dffeM5YMe9cW3KhTpc. Actual assistant + idle errors:
  **provider.invalid-request: Unsupported service_tier: flex**. Sign-in worked.
- Root cause: old selector searched for "codex" in model ID, then took last catalog
  entry. Current subscription catalog uses Sol/Terra/etc; last was gpt-5.6-luna-flex.
- Implemented shared selector: newest discovered standard GPT Sol (actual current
  catalog gpt-6.1-sol), rejecting Flex/priority/ultrafast entries and unsupported
  explicit selections. API approval and worker execution share it. No random model
  fallback. Fresh approval of an old retry resolves to the supported standard model.
- Connectors now shows **Codex model**; approval log includes actual selected model.
  Gateway preserves assistant/idle provider errors (redacted message/type only,
  no response bodies/headers) instead of generic "OpenCode session failed".
- Owner's Docker news scope now has read-only official Docker blog/docs/GitHub URLs;
  Kubernetes URLs granted for Kubernetes requests. No arbitrary network/shell grants.
- 89 automated tests + production build and focused formatting pass. Added regression
  catalog with no Codex-named model and Flex last; cloud approval fixture selects
  Sol; error sanitization, missing model/tier guards and documentation scope tests.
- Fix DEPLOYED. Both containers healthy; actual connection remains authenticated
  and default model is openai/gpt-6.1-sol. Connector browser check passed (7.7s),
  including the displayed model. All existing task records, including the owner
  failure, are unchanged; no new task or hosted inference was started.
- **Do not automatically rerun owner's failed task or perform paid cloud tests.**
  Owner should use Retry and then approve the new run. Original failed task/history
  stays untouched. Successful live Sol execution still requires that owner action.
- Evidence: docs/v3/evidence/sol-model-fix/. README updated. Entries below historical.

# Current state — OpenCode wrapper deployed, 2026-11-16

This section supersedes the historical notes below.

- Live http://127.0.0.1:4310 now uses persistent **OpenCode 2.3.0** in Docker
  for routing, chat, planning and specialist tasks. Ollama remains native for GPU.
  No separate host bridge is needed by this default path. Existing dashboard,
  World, rooms/agents, header Auto/Ollama/Codex and reversible history preserved.
- Connectors now has real OpenCode ChatGPT device sign-in and a discovered free
  manager selector. Native `codex login` does NOT sign OpenCode in. Owner must use
  **Connect ChatGPT subscription**, complete sign-in, then explicitly approve a
  task. Current OpenCode connection is signed out. Existing owner-enabled cloud
  flag is preserved; it cannot bypass connection or per-task execution approval.
- Actual free hosted manager probe returned **429** with retryAfterMs=16593000.
  Cooldown persists; no retry/circumvention/paid fallback. Manager presently uses
  local Ollama through OpenCode and reports fallback + actual model truthfully.
  No paid cloud task was executed or verified. Free availability/speed unverified.
- Real app task e185f2f7-8661-4065-b3ac-86bca2784220 completed a read-only README
  review through OpenCode in **9.837s**, real reported usage, no changed files.
  Local gateway checks also confirmed HTTP auth, cloud approval/workspace/edit
  denials, replay rejection, read-only tool denial, actual interrupt/idle confirmation.
- Fixed V2 relative permissions and `tool.use action:resource` policy patterns;
  SDK busy/idle timestamps; explicit workspace prompt; failure on denied tools;
  atomic run journal; reservation before async launch; disconnect interruption;
  unconfirmed stops retain the execution lock. Plugins/MCP/shell/subagents denied.
- Browser routing found empty output caused by unsupported `think:false` on
  Ollama's OpenAI endpoint. Use `reasoning_effort:"none"` (verified official source
  and actual local call, 1.214s). Empty replies now produce a clear no-task error.
- Old owner Kubernetes tasks were **approved_handoff**, never executed. UI says
  **Manual run pending**, collapses the alternate Terminal handoff, and permits a
  fresh explicit real-run approval after connecting. Cancelled work stays cancelled.
- **85 automated tests + production build passed**. **25 distinct browser checks
  pass**: 22 in broad run, then all 3 corrected real routing/background/manager
  checks in 28.1s. Initial Mac browser binaries were absent; existing Docker Chromium
  used successfully. Focused formatting passed. Real tests include room-switch
  continuity, shared queue and exact PM ownership/animation at OpenCode station.
- All **87 pre-deployment task JSON records unchanged**; history hiding affects a
  separate table. Proven old UI fixtures soft-hidden, leaked test instance archived;
  tests now clean their own histories. Production local task survives restarts.
- README has exact default startup/sign-in: **npm run docker:up**, then Connectors.
  Gateway credentials/session journal live only in private opencode-data volume;
  unpublished worker API requires private bearer token. API remains loopback-only.
- Evidence: docs/v3/evidence/opencode-wrapper/. Source tests
  tests/opencode-v2.test.ts; optional actual local diagnostic
  scripts/verify-opencode-gateway.mjs (copy into worker, run as node, when idle).
- Own isolated servers on 4326/4327 stopped using original PTY sessions; probe
  container removed, volume retained. Owner's native bridge was left alone.
- Remaining: owner OpenCode sign-in + a specifically approved live subscription
  task; real cloud edits need explicit workspace grant/checkpoint. General shell,
  arbitrary network/SSH/production operations remain unavailable. No claim that
  free models remove subscription limits or guarantee lower latency. Do not repeat
  Docker native Codex namespace/sandbox investigation or bypass its restrictions.

# Current work — execution selector and task history controls, 2026-11-16

- Owner requested a header Auto / Ollama / Codex switch and Clear task history.
- Implemented browser-persistent accessible radio selector. Explicit modes are
  passed through routing proposal and task creation, override default recommendations
  and agent provider preferences; Auto preserves previous routing. Reviewed mode is
  immutable: changed-mode proposals rejected; stale in-flight UI reviews discarded.
  Codex selection only queues awaiting approval, never authorizes hosted execution.
- Clear history hides requested terminal rows in the current view using a separate
  SQLite table. Task JSON, logs, usage, dependency records and ongoing/pending work
  are untouched. Restore history reverses it, including after reload/restart.
- Updated task dialog to follow selected mode and use provider-neutral copy. Mobile
  header fits the new controls; native radio keyboard movement supported.
- **82 automated tests + production build pass.** Auto / Ollama / Codex also
  verified with real local Qwen routing; no tasks or cloud inference started by
  those checks. Feature/owner browser checks pass (5/5, 22.1s); final broad repeat
  pending after fixing a startup room-selection race uncovered by the suite.
  Explicit room selection now wins over bootstrap; agent lists are scope-filtered
  and task submission waits for a matching registry. Latest API image deployed.
- Owner Codex setting remains enabled, but native port 4314 is currently offline.
  Do not launch the native executor from this restricted agent session or silently
  switch providers. No hosted execution is authorized by this request. Removed the
  stopped test-only container (auth/state volumes retained) to avoid orphan warnings;
  current Docker sandbox limitation recorded below, do not investigate again.

# Container connector investigation — 2026-11-16

- Owner asked whether the now-running native bridge can be containerized. Built
  Dockerfile.codex with official pinned Linux ARM64 Codex 0.169.0; optional
  compose.codex.yaml, docker:codex / codex:login / codex:status commands added.
  Native default compose/npm docker:up kept intact; no live API/provider switch.
- Container: non-root, read-only root and workspace, cap_drop ALL, no privilege
  flags/Docker socket/published port/host credential mount. Separate codex-auth and
  codex-state volumes. Private shared bridge token and fixed workspace mapping.
- Actual Docker test: CLI starts, authentication endpoint reports not authenticated,
  unauthorized HTTP gets 401, workspace writes get EROFS. Restricted Codex sandbox
  fails because bubblewrap cannot create a namespace on this Docker host. Legacy
  Landlock is incompatible with filesystem-restricted policies per current docs;
  no bypass, privileged mode or weakened seccomp added. Do not repeat this probe
  without an external Docker/kernel policy change.
- Added startup sandbox probe + hard execution guard for Docker. Reports unavailable
  and HTTP 503 BEFORE any cloud execution. Verified actual container and fixture
  regression. No account credentials copied, no sign-in or hosted inference run.
- Container image is ready as opt-in but execution is blocked here. Test-only
  container stopped after checks. Owner's native bridge remains authenticated,
  execution adapter available, owner-enabled state preserved; API remains ready.
- README gives a one-line nohup background startup for native mode (owner runs it
  from normal Terminal after Ctrl+C), plus Docker limitation and opt-in/rollback.
- Source recognizes private codex DNS, configurable bridge paths/binding/runtime,
  Docker auth instructions and truthful unavailable messaging. **78 automated
  tests, production build and formatting pass.** Evidence in
  docs/v3/evidence/container-connector/. Container-aware UI/API changes are source
  only; live native dashboard was not restarted or switched during this follow-up.

# Bridge startup follow-up — 2026-11-16

- Owner hit EADDRINUSE on port 4314. Confirmed listener PID 72132 belongs to
  this repository and authenticates with its private token; still metadata-only.
- Graceful SIGTERM from the agent was rejected (operation not permitted). No
  bypass attempted; owner must stop that old process from their normal Terminal.
- Added a server error handler: actionable port-conflict instructions, clean exit 1,
  no unhandled stack trace, existing listener untouched. Regression test passes
  using a real occupied ephemeral port; no hosted inference invoked.
- README troubleshooting updated. Dashboard containers need no rebuild for this
  native-script-only fix. Start new bridge only after old listener stops.

# Current state — compact owner workspace, 2026-11-16

- Latest owner direction: fewer pages and less configuration. Studio has one routing
  request box, truthful token-quota availability, active/idle counts and current queue.
  Six tabs: Studio, Studio World, Agents, Tasks, Logs, Connectors. Runs merged into
  Tasks; workspace and advanced configuration moved under Connectors.
- Agents shows current instances plus the categorized full library. World characters
  and agent cards have soft-remove × controls; running removals are rejected by the
  existing backend, and historical tasks remain intact. Advanced instructions/skills
  remain reachable via agent configuration. World duplicate panels removed.
- Tasks shows assigned instance, elapsed time and provider-reported input/output
  tokens. Instructions, changes and completed execution logs collapse. No fabricated
  remaining quota; providers do not expose it. Room registry responses are scoped
  to prevent a late response from replacing another room's visible team.
- Added optional native read-only Codex adapter: disabled until owner enables it in
  Connectors AND approves each immutable task. Host CLI credentials stay native;
  fixed workspace mapping, no shell interpolation, named read-only permission
  profile, command network disabled and common credential paths denied. Shared
  serial queue, logs/usage, process-group cancellation, bounded timeout/output,
  journaled IDs, no replay after uncertain termination. Editing remains manual.
- Current port 4314 bridge is still the older metadata process; owner must stop it
  in its Terminal and run npm run host:bridge to load updated source. Source native
  connector tested temporarily on 4316, authenticated ChatGPT metadata verified,
  unapproved execution denied; test process stopped. No hosted inference occurred.
- CLI accepts permission profile configuration; nested macOS sandbox execution is
  denied in this agent session (sandbox_apply: Operation not permitted). Actual
  hosted execution is unverified and requires an owner-approved test from a normal
  Terminal-hosted bridge. No bypass of the sandbox is implemented or attempted.
- Verification complete: **76 unit/integration tests**, production build and final
  **19 live Docker browser checks (29.3s)** pass. Real Qwen LOCAL/CLOUD classification
  passed in the initial browser run; no cloud task launched. Final screenshots
  inspected: three idle agents, clear queue, collapsed task details and World ×.
  New API image deployed; worker healthy. All 59 pre-update task records are byte-
  for-byte unchanged. Active instance IDs unchanged; cloud execution stays disabled.
  Evidence: docs/v3/evidence/compact-workspace/.
- README updated with new navigation, instruction editing, connector enablement,
  per-task cloud approval, read-only scope, recovery and precise verification limits.

# Current state — full agent library and general AI workspace

- User's latest product direction supersedes Godot-specific defaults: Zarduk is a
  general AI workspace. The earlier backlog remains useful for foundations, but
  do not re-enable retired game bindings or native engine controls automatically.
- All 283 Agency Agents at 8ae6164602c95ca78828b148b9052460ee426885 imported into
  SQLite across 18 categories. Eight sanitized, zero failed. Source clone retained
  in data/agency-agents/source; MIT attribution and original hashes preserved.
- Drawer: search/category/pagination/local previews, drag to room + button placement,
  independent read-only instances. Whole 4.68 MB config export/preview verified.
  Import jobs persist progress/failures and reconcile interrupted imports.
- Active default: workspace/ -> /workspaces/main, base `docker compose` only. New
  General Workspace manager/engineer/reviewer; infrastructure/custom agents retained.
  Old Game room, native game templates and engine skills disabled/retired. Historical
  task records remain unchanged and readable via archived-history toggle.
- Copied game/sandbox/validation artifacts moved (not deleted) to
  data/archive/godot-setup-2026-11-16; manifest records mappings. Original external
  game repo untouched. Historical prompts/scripts under docs/legacy/godot.
- Codex host bridge source is now metadata-only; existing 4314 process still serves
  sign-in status. Restart it manually to load new source if desired; agent sandbox
  could not signal older native bridge processes in earlier turns. No paid cloud
  execution performed. Direct Codex dashboard execution remains unfinished/manual.
- Real local OpenCode task b2986351-2d19-43e4-b1d4-d074c12a4ca8 completed (exit 0,
  no changed files) on new workspace using qwen3.5:4b. README summary verified.
- 70 unit/integration tests + build pass. Final 18 live browser checks pass in
  38.0 seconds after fixing old global logs and eliminating repeated full-catalog
  registry reads. Five-request registry median improved from 599ms to 57ms with
  the same 11 active instances; editor review/reject/rollback/reload took 3.3s.
- Latest API image deployed with event boundary fix. Worker remains healthy on
  generic mount. No active tasks before restarts. Pre-migration backup inside volume:
  /data/before-general-workspace-final.sqlite. 54 pre-migration tasks preserved.
- Preservation verified: all 54 pre-migration tasks byte-for-byte unchanged; all
  eight protected original/copied game instruction files unchanged (copies now in
  archive). All 283 profile paths/hashes/notices accounted for. Final config export
  validates after migration; Ollama/OpenCode online, Codex authenticated; no active
  tasks and no cloud tasks started. Screenshots inspected and saved with evidence.
- Final source native metadata bridge test passed (401 without token, authenticated
  Codex status with token, 404 for removed engine routes); test process stopped.
  Shared server station ignores archived approvals. Focused World/approval checks
  passed after that final polish. README, category guide and status file updated.
- Work complete for both latest requests. Resume foundational V3-002 only when
  asked; no engine integration work is pending for this scope.

# Current work — Zarduk owner UI follow-up, 2026-11-16

- Implemented per-instance agent Markdown editing: strict proposals, diff/review,
  approval/rejection, immutable version/history, reviewed rollback, atomic audit.
  Project instructions and existing task snapshots are preserved. Exact-instance
  editor shortcut is available from World characters.
- Renamed visible product to Zarduk; removed decorative macOS window controls.
- Compact UI: duplicate roster removed; creation, model/permission settings, skill
  requirements and setup/help collapsed. Waiting World agents show exact approval
  scope/reason and controls immediately. Approval board filters pending work.
- Codex metadata check confirms CLI 0.169.0 signed in via ChatGPT. Execution remains
  manual handoff, explicitly unverified. No hosted inference used. README documents
  sign-in, private host bridge, approval and manual run steps.
- 58 unit/integration tests and production build pass. 13 real browser checks pass;
  desktop/mobile screenshots inspected. Final label/catalog cleanup repeat passed
  (13/13 in 27.8s). Evidence in docs/v3/evidence/owner-ui/.
- Real direct Ollama analysis task 132edcd1-69a6-410d-b13f-3b3663aa4aff completed
  using approved instructions; expected marker observed. Godot native isolated
  validation 8e286290-8cf3-4e4c-86a9-67414c4c3c3f completed, exit 0.
- Original 49 tasks and agent records unchanged; eight protected game instruction
  files unchanged. Consistent pre-update DB backup: /data/before-owner-ui.sqlite.
- Native bridge on 4314; old 4313 process could not be signalled under sandbox and
  remains untouched. Config/Compose/README use 4314. No new models/dependencies.
- Completed: final browser results, inspected screenshots, healthy Docker/host
  connections, format checks and implementation status updated. Studio is live on
  http://127.0.0.1:4310. Resume backlog V3-002; V3-012 remains partial until scoped
  principals/agent proposal identity and foundation tickets are implemented.

# Multi-department extension progress

## Authoritative roadmap handoff — 2026-11-16

- Read the supplied AI Studio V3 backlog; preserved its exact source and SHA-256 in
  `docs/v3/implementation-backlog.source.md` and `docs/v3/implementation-status.md`.
- **Checkpoint 0 / V3-001 complete.** Fresh `npm run check`: 45 tests + production
  build pass. Nine preservation-focused live browser checks pass. Native isolated
  Godot check exit 0; SQLite read-only quick_check ok.
- 82 protected source/definition files unchanged; 49 task records' captured metadata,
  registry and chat count unchanged. No service restart or coding/cloud task launch.
- Live: two departments, 14 enabled instances, Ollama/worker/bridge healthy. Studio
  root still has no Git repository; native host OpenCode 2.3.0 differs from active
  Docker adapter 1.19.5.
- The status file maps every backlog ticket. Missing foundations: constrained
  migrations/domain relations, `/api/v1` scoped principals/auth, reviewed definition
  revisions, timed scheduling, knowledge/RAG and MCP. Cloud remains handoff only.
- **Next: V3-002 after this requested checkpoint report**, beginning with consistent
  backup/restore verification. Preserve stable instance IDs and alias existing
  `infra_*` roles to backlog `dev_*` roles; do not blindly rename project instructions.
- Follow declared dependencies: V3-024 needs V3-021 despite its placement in the
  recommended Checkpoint 1 summary. No major architecture changes made this turn.

The earlier extension journal below is retained as history. Use the status file
above as the current source of implementation truth.

## Previous extension verification

Current: extension verified; release services running and healthy at 127.0.0.1:4310.

Baseline: verified V3, 29 unit/integration + 8 real-browser tests. Original
AGENTS.md unchanged. Docker studio/worker share native Ollama; cloud is handoff only.

Implemented and tested:

- Persistent departments, versioned templates, stable instances, skills/presets.
- Game and Infrastructure defaults, 14 instances. Read-only infrastructure policy.
- Instance lifecycle, compatibility, owner workspace-edit consent; no sensitive adapters.
- Commit-pinned Agency discovery/preview/selective import with retained MIT notice.
- Config export/validated import into disabled read-only copies.
- Shared scheduler admission, owner memory budget, availability and usage metadata.
- Instance assignment snapshots, per-room chat/manager context and plan routing.
- Department switchers, independent context, global task links and room selector.
- Team/instance editor, actual skill drag-and-drop, presets, versioned template preview.
- Department World characters, common server activity, inspectors and accessible drawer.
- 45 unit/integration tests pass. All 14 browser cases verified across runs: final
  full run passed 13/14; slow coding exceeded the old 200s deadline but completed
  at 299.038s + QA 4.143s. Targeted rerun using configured 600s task budget passed.
  Exact manager/clone ownership and active-manager archive guards are verified.
- Actual cloned Network Engineer OpenCode task completed with no edits (29.509s),
  followed by queued manager analysis (2.116s). Switching rooms did not cancel work.
- Real Agency DevOps Automator preview/import retained MIT attribution and revision.
- Actual department-owned cancellation, SIGKILL and orderly restart checks pass:
  queued work resumes once, dependencies wait, no duplicate starts; registry/skills,
  policies, templates, plans and approvals survive unchanged.
- Format/build checks pass; production audit: zero known vulnerabilities. Desktop,
  infrastructure office, skill-library and phone screenshots visually inspected.

Remaining: actual configured cloud/remote/production adapters, image/audio generation,
visual arbitrary-template authoring, broader usage aggregation and richer office layout.
Local concurrency stays one. Model/permission metadata never grants sensitive tools.
Invalid manager proposals get one bounded correction; strict DAG checks still gate activation.
Report: docs/DEPARTMENTS_STATUS.md. Evidence: docs/diagnostics/departments-*.json.

Upstream inspected at 8ae6164602c95ca78828b148b9052460ee426885. Markdown profiles
have YAML metadata; integrations normally generate/install tool-specific files.
We never execute upstream scripts or install its entire agent tree.

## Gateway checkpoint — 2026-11-16 19:55 UTC

- Actual V2 gateway tests passed: real Ollama read of workspace README, reported
  session tokens, HTTP authentication, unapproved-cloud/unauthorized-workspace/edit
  admission denial, task-ID replay rejection, real read-only edit tool denial with
  no file creation, actual session interrupt and confirmed idle. Evidence:
  docs/v3/evidence/opencode-wrapper/gateway-verification.json.
- Fixed V2 relative permission paths, policy `action:resource` matching, busy/idle
  timestamp handling, explicit workspace in prompts, permission errors treated as
  failures. Deny plugins/MCP/shell/subagents; private worker volume keeps auth.
- Backend fixtures cover separate OpenCode OAuth, no run on connector enablement,
  fresh approval for old blocked manual handoff, immutable single execution,
  actual event/usage normalization and restart recovery. 84 tests + build pass.
- Latest final source adds longer manager output variant, actual manager/fallback
  metadata, disconnect interruption and fail-closed unconfirmed stop. Rebuilding
  final Docker images now. Production still original backend until safe switch.
- README now documents default Docker/OpenCode and browser subscription sign-in.
  Native bridge no longer needed after switch; do not stop owner bridge PID23283.
- Next: stop own probe, verify production idle, deploy worker+API, live local task
  through app, browser regression tests, update status/final evidence. No paid cloud
  task has been executed; account login must be done by owner via Connectors.
