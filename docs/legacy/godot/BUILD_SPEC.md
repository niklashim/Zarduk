# AI Game Dev Studio — Product and Technical Specification

## Goal
A local browser-based control center for Godot development. The user primarily chats with a local Qwen manager. The manager can propose subtasks, recommend local or cloud agents, and request explicit approval for cloud work. The dashboard runs and monitors real OpenCode tasks, captures logs, and validates Godot projects.

## Hardware and deployment
- Initial: M1 Pro MacBook, memory capacity to be detected; Ollama and dashboard on one host.
- Later: M3 Pro MacBook Pro, 18 GB RAM, 512 GB SSD as dashboard/Godot workstation; optionally use M1 Pro as a remote Ollama host over a trusted LAN.
- Bind web UI and backend to 127.0.0.1 by default. Remote access is opt-in, authenticated, and never exposes unauthenticated Ollama or shell execution.

## Recommended stack
- React + TypeScript + Vite frontend
- Node.js + TypeScript backend (Fastify or Express), with Server-Sent Events or WebSockets for updates
- SQLite for persistent tasks, sessions, event logs and settings
- Ollama HTTP API for local manager chat
- OpenCode via its supported server API or a carefully managed CLI subprocess; detect installed version and use documented interfaces
- Git and Godot headless CLI via constrained subprocesses
- A single repository with `apps/web`, `apps/server`, `packages/shared`, docs and tests

## UI layout
Match the supplied reference image in spirit: dark macOS-inspired dashboard, left navigation, top connectivity strip, central Qwen manager chat, agent cards, active tasks, right-side system health and activity log. Responsive at laptop widths. Keyboard-accessible controls, clear contrast, loading/empty/error states.

### Pages / panels
1. Studio: project selector, chat, task proposals, agent status, live event feed.
2. Agents: model, provider, capabilities, permissions, idle/running/error state, current task, last heartbeat.
3. Tasks: queue, dependency graph, assigned worker, start/cancel/retry, timestamps, exact outcome.
4. Runs: streaming stdout/stderr or provider events, exit code, file diffs, validation results.
5. Project: configured Godot root, Git branch, dirty status, Godot binary path.
6. Settings: Ollama URL/model, OpenCode executable/endpoint, cloud approval policy, concurrency, resource limits.

## Execution architecture
- Browser never executes shell commands directly; backend owns subprocesses and validates inputs.
- `TaskManager` persists tasks with state machine: queued -> awaiting_approval -> running -> validating -> completed/failed/cancelled. Support blocked and interrupted states.
- `OllamaManager` asks Qwen to propose a typed JSON task breakdown; validate with a schema, reject malformed responses, and show a human-editable plan.
- `Router` combines deterministic rules with Qwen recommendations. Cloud use always needs explicit approval by default. Qwen is not trusted to bypass policy.
- `OpenCodeAdapter` starts supported sessions/runs, streams actual events, records process IDs/session IDs and termination status, and supports cancellation. Do not pretend a model response is an executed task.
- `GodotValidator` checks executable availability, runs supported headless editor/script checks, captures exit code and output. If no Godot binary exists, show 'Not configured', not 'Passed'.
- `GitGuard` checks working tree, creates an optional pre-run checkpoint/branch with user consent, and surfaces diffs; never silently discard changes.
- `ResourceMonitor` displays real local CPU/memory where available. Cloud subscription remaining quota is 'Unavailable' unless a supported, reliable data source exists.
- Run only one code-editing task per working tree by default; allow parallel read-only QA or isolated worktrees later.

## Security / reliability
- Allowlist project directories, executable paths and provider endpoints.
- Avoid arbitrary shell execution from untrusted chat output. Use typed operations and permission prompts.
- Protect against prompt injection in repository files and agent outputs; treat both as untrusted.
- Restrict localhost CORS; do not log credentials, OAuth tokens or API keys.
- Support clean cancellation, restart recovery, retries with caps, timeouts and clear error messages.
- No invented progress percentages. Use real stage/status, timestamps, events, and measured counts.
- Cloud actions require explicit approval; prevent automatic paid API fallback.
- Keep provider-specific code behind adapters so swapping OpenCode or Ollama versions is possible.

## Build milestones
### M1 — Functional vertical slice
- Scaffold UI and backend, SQLite persistence.
- Ollama health/model check and real chat.
- OpenCode detection and one real task launch in a selected sandbox project.
- Real-time task status, streamed logs, cancel, errors.
- Basic responsive layout based on image.
### M2 — Godot and safety
- Project selector and Git status.
- Godot headless validation with captured output.
- Cloud approval gate, local-first routing policy, file diffs.
### M3 — Specialized agents
- Agent definitions for Godot coder, environment artist (code/shaders only), dialogue writer and read-only QA.
- Model/provider assignment per agent, queue, dependencies, bounded retries.
### M4 — Two-Mac support
- Configurable remote Ollama host, network/authentication safeguards, connection tests.

## Acceptance criteria
- User can start the app locally and see actual Ollama/OpenCode connectivity states.
- User can send a chat message and get a real Qwen response.
- User can submit a Godot task, approve routing, and see a real OpenCode run and logs.
- A completed run displays actual changed files or a truthful 'no changes' result.
- Cancellation stops the underlying run; a refresh preserves history.
- Godot validation shows actual output/exit status or an honest unavailable state.
- Cloud use never occurs without required approval.
- Demo/mocked data is clearly labeled and not presented as live.
- README includes exact install, configuration, dev/start/test commands for the implemented stack.
