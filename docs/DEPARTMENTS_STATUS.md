# Multi-department studio extension

Implemented incrementally on top of the verified V3 application. Original dashboard,
task history, Godot bridge, Git safeguards and canonical Game Development roles
remain available. No original AGENTS.md or game source was overwritten.

## Delivered

1. Persistent department, template, instance, skill and preset records in SQLite.
   Game Development and DevOps & Infrastructure start with fourteen stable instances.
   Existing tasks gain Game Development ownership without changing IDs or outcomes.
2. Header and Studio World department selectors, independent department/project chat,
   room workspace configuration and custom rooms. Switching never calls cancellation.
   Global task links open the correct department and original execution workspace.
3. A global registry supplies specialties, installed skills, workspace/tool policy
   and model inventory to local Qwen routing and reviewed plans. Cross-department
   task delegation requires visible owner consent. Reviewed plans can span rooms
   and dependencies; assignments retain exact identity/template/policy snapshots.
4. A searchable skill drawer with native drag-and-drop, keyboard assignment,
   dependency expansion, tool/permission compatibility, multiple attached skills
   and reusable presets. Integration declarations are separate from instructions.
5. Instance create, clone, configure, enable/disable and archive workflows. New or
   cloned instances start read-only. Workspace edit grants require explicit owner
   consent. Disabling does not stop an approved active run; archiving an active
   instance requires finishing or explicitly cancelling its work first. History
   retains the instance ID and assignment snapshot.
6. Selective Agency profile discovery, preview and immutable version import with
   source path, commit, content SHA-256 and full MIT notice. Duplicate names cannot
   overwrite identities. Existing instances remain pinned to old templates.
7. Configuration export and previewed import, with validated references, dependency
   cycles, duplicate IDs, workspace IDs and size limits. Imports use fresh IDs and
   disabled read-only instances. Sensitive permission declarations are stripped.
8. A shared scheduler with one global execution/inference lease, owner memory budget,
   model/service availability checks, reported tool-capability checks and bounded
   polling. Oversized/unavailable tasks wait without starving eligible tasks in
   other rooms. No automatic model unload/download or cloud fallback occurs.
9. Department-specific pixel office teams and labels, an infrastructure color theme,
   common live server stations, moving instance characters, skill/identity inspectors,
   global task overview, mobile controls and reduced motion.
10. Task execution usage from actual OpenCode/Ollama counters, indexed by department,
    instance, task and provider. Missing counters and monetary costs are unavailable.

## Agency Agents inspection and attribution

Source: [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents).
Initial inspected revision: `8ae6164602c95ca78828b148b9052460ee426885`.
The importer pins the actual catalog revision at discovery; source revision and
content digest are stored on each imported template.

The source organizes agent Markdown files into discipline directories such as
`engineering`, `game-development`, `security`, `testing` and `project-management`.
Profiles contain YAML frontmatter and Markdown instructions, workflows and examples.
Its normal integrations convert/install tool-specific files; the OpenCode guidance
describes schema conversion for colors, fields and subagent mode. This application
uses its own constrained primary execution adapter and never runs those scripts,
copies the whole repository, registers upstream tools, or installs global agents.

The inspected repository is MIT licensed, copyright **2025 AgentLand Contributors**.
The original notice is retained in
[third-party/agency-agents-LICENSE.txt](third-party/agency-agents-LICENSE.txt) and in
each imported template/export. License changes stop imports for manual review.
The preview only parses bounded single-line name/description metadata; it does not
evaluate YAML tags, Markdown, shell blocks or embedded tool configuration. Profiles
with unsupported multiline metadata are reported as unsupported. Catalog discovery
lists candidate paths; profile compatibility is confirmed during preview.

## Verification

- **45 unit/integration tests pass** in seven files, preserving all 29 V3 tests.
  New coverage includes defaults, cloning/archive/history, permission grants,
  sensitive-tool blocking, skill compatibility, global routing, cross-room consent,
  background queue continuity, memory admission, non-tool models, chat separation,
  instance-aware plans/dependencies, configuration import/cycles and SQLite reopen.
- Six new Chromium tests pass against the live Docker stack: distinct teams/rooms,
  drag-and-drop with dependency and permission checks, actual Agency preview/import,
  real cross-room background execution, narrow-screen library controls and exact
  manager-instance ownership during a real chat request. Cloning a manager does
  not make both characters animate; active-manager archival is blocked.
- The earlier complete Docker regression passed all 44 tests and 13 browser tests.
  The expanded run passes 45 unit/integration tests and 13 of 14 browser checks;
  its preserved coding smoke exceeded the old test deadline but later completed.
  The smoke test now follows the configured application task deadline; its targeted
  rerun **passed**, including actual changed-file/diff, dependent Godot QA and refresh
  assertions. **All 14 browser cases are verified across these runs.** Keyboard
  Escape/focus handling and reduced-motion controls pass.
- Actual department-owned cancellation, SIGKILL recovery and orderly restart
  checks pass. Queued Game Development analysis resumed once after the Infra
  task was interrupted; a failed dependency stayed waiting. Registry, skills,
  templates, policies, plans and cloud decisions survived unchanged. Interrupted
  tasks had exactly one worker start and were never replayed.
- The first actual instance-bound Network Engineer OpenCode task completed in
  **29.509 seconds**, with no changed files. Its queued Game Development local
  analysis followed in **2.116 seconds**, after the shared lease released.
  OpenCode reported input/output counters of 1,616/169 for that task; Ollama
  reported 358/42 for the queued analysis. These are observations, not estimates
  or performance guarantees.
- A later actual coding run took **299.038 seconds**, followed by **4.143 seconds**
  of successful native Godot QA. The first OpenCode step event appeared after
  **236.646 seconds**. That event delay includes OpenCode/provider startup and
  inference waiting; it is not an isolated Ollama TTFT measurement and does not
  establish the cause. The 200-second browser poll expired while the application
  continued within its configured 600-second task budget. The test budget now
  uses the same configured bound. Local coding latency remains variable.
- The successful targeted rerun reported **7.3 minutes** of browser test time.
  Stored wall-clock timestamps diverged from that active test duration during the
  run, so their delta is not used as an inference benchmark. Timeout timers remain
  bounded independently of these displayed wall-clock timestamps.
- CLI logs confirm a separate title-generation stream and the main coding stream
  within a local OpenCode job. Native logs show two long `/v1/chat/completions`
  requests during the outlier; subsequent tool turns were shorter. This identifies
  additional internal inference work, but does not isolate its cause or justify
  blaming the configured context size. No speculative provider setting was changed.
- A cloud recommendation stayed awaiting approval with no PID or execution. Owned
  cloud smoke proposals are explicitly rejected after checking the gate. No cloud
  inference or production infrastructure operation was run.
- The real Agency preview/import retained the DevOps Automator source path, pinned
  commit, content digest and full license text, without installing executable code.
- Production TypeScript/Vite/server build passes. Browser output is approximately
  337 KB JavaScript / 104 KB gzip, with no new runtime dependency.
- Formatting passes and the production dependency audit reports zero known
  vulnerabilities. Both release containers are healthy and the dashboard is
  published only on `127.0.0.1:4310`.
- An earlier regression exposed a model-generated self-dependency. It was rejected
  before task activation; the manager now permits one bounded local correction
  attempt for invalid plans. Strict graph validation stays in place; a second
  invalid proposal fails clearly without starting tasks or invoking cloud.

Raw evidence: [departments-live-verification.json](diagnostics/departments-live-verification.json).
Restart evidence: [departments-recovery-verification.json](diagnostics/departments-recovery-verification.json).
Screenshots under `test-results/`: `studio-infrastructure-room.png`,
`studio-skill-library.png`, `studio-background-delegation.png`,
`studio-departments-phone.png`. Rendered desktop, office and skill-library
screenshots were visually inspected.

## Boundaries and unfinished capabilities

- **Cloud execution remains disabled/unverified.** Codex is an approval-gated
  prepared handoff, with a zero execution limit. No cloud credentials, price
  estimates or subscription quotas are invented. A real cloud adapter still needs
  configuration and separate authorized verification.
- SSH, secret access, Terraform apply, Kubernetes/network mutations, remote probes
  and production deployments are unavailable. Sensitive permission grants are
  rejected. Infrastructure can analyze supplied non-secret context or inspect an
  authorized local workspace through read-only OpenCode.
- Workspace edit grants apply only to configured local mounts. Shell, network,
  subagents, configuration changes and credential paths remain denied in the worker.
  Broad grep is denied to avoid bypassing sensitive-file read rules. Known secret
  patterns are rejected on input and redacted from events/diffs; secret files are
  excluded from text diff previews. This is defense in depth for trusted projects,
  not an OS isolation guarantee for hostile repositories or a universal secret
  detector. No host SSH/cloud credentials are mounted into the worker.
- Local concurrency is deliberately fixed at one on this workstation, including
  manager inference and QA. Shared-service model loading is controlled by Ollama.
  Memory admission uses reported allocations/model file size against an owner
  budget, not an invented host free-memory reading or a guarantee against OOM.
  Manager inference shares that lease: routing/chat report busy during active
  inference; direct reviewed task queuing and room inspection remain usable.
- Skills are instructions and declarations for existing integrations. There is no
  arbitrary plugin/package installer. Only configured local Ollama/OpenCode/Godot
  integrations execute; image/audio generation remains unavailable.
- Template editing currently uses versioned configuration import/API records;
  there is no visual arbitrary-template authoring editor. Imported profile updates
  create new versions; rebinding an existing instance requires a new instance.
- Usage currently covers task execution. Chat/planning/classification usage is not
  aggregated. Counter semantics follow each provider; they are not billing totals.
- Direct tool-free analysis has no repository-reading tools and cannot claim it
  inspected files. Use read-only OpenCode for file inspection. Godot remains an
  isolated editor import/parse check, not a full gameplay or infrastructure suite.
- Offices reuse the same lightweight scene geometry with distinct teams/themes.
  Additional instances use compact shared floor positions; a very large team can
  crowd the scene. The text roster and inspector remain available for every member.
- Changes execute in reviewed authorized workspaces; diff acceptance is after
  execution, with no automatic rollback. New filesystem roots still require owner
  configuration of PROJECTS_JSON, Docker mounts and bridge mappings together.

## Startup and repeatable checks

With Docker Desktop, native Ollama and an existing local model available:

```sh
# Existing room copy is retained; this does not overwrite the original project.
node scripts/prepare-room.mjs /Users/him/Documents/Repo/the_room
# Terminal 1; skip if the authenticated bridge already runs on 4313.
npm run host:bridge
```

In terminal 2:

```sh
docker compose -f compose.yaml -f compose.room.yaml up --build -d
```

Open **http://127.0.0.1:4310**. Model/worker/database services are shared across
departments. The worker has no public port. Without the game copy/bridge, the
generic sandbox still starts with `docker compose up --build -d`.

```sh
npm run check
npm run format:check
docker compose -f compose.yaml -f compose.room.yaml --profile test run --build --rm e2e
# Idle test stack only: explicitly restart the API to verify department recovery.
STUDIO_ALLOW_RESTART_TEST=1 STUDIO_DEPARTMENT_TEST=1 node scripts/verify-v3-recovery.mjs
```

The full browser suite makes real local model calls and an additive sandbox code
change. Agency tests read public GitHub metadata and selectively import one local
template. They never invoke upstream installers or cloud inference.
