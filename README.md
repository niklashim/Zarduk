# Zarduk

Zarduk is a local-first workspace for coordinating AI agents across coding,
design, research, and QA. Give each studio a team and a project folder, submit
work as an epic, and follow assignments, approvals, and results from the
dashboard, the pixel office, or Room Chat.

![Studio World showing a demo team, task board, and Ollama and OpenCode stations](docs/screenshots/studio-world.png)

## Quick start

You’ll need Docker Desktop, Node.js 24 or newer, Git, and Ollama running on your
host with a tool-capable model installed. The default model is `qwen3.5:4b`.
Pick an installed model from the Ollama selector in the header.

Start the stack from the repository root.

```sh
npm run docker:up
```

Open **http://127.0.0.1:4310**. Startup prepares `workspace/`, initializes its
Git working tree if needed, and builds and starts the Studio and OpenCode
containers. The Studio interface is available on loopback. The default
workspace and its guidance files are created only where they’re missing.

Use **Open project folder…** in the workspace dropdown to select an existing
repository from the mounted project library. The default library is the parent
directory of this repository. Projects stay in their original locations, and
each task keeps the room and workspace selected when it was submitted.

## Tour the app

These screenshots use a demo workspace. The tasks, chat, and connection
statuses illustrate the interface.

| Section          | What you can do there                                                               |
| ---------------- | ----------------------------------------------------------------------------------- |
| **Studio**       | Submit an epic and see current work, active agents, and the queue.                  |
| **Studio World** | Inspect agents, the task board, approvals, and model connections in a pixel office. |
| **Room Chat**    | Follow agent updates, tag teammates, and ask the Project Manager to hand off work.  |
| **Agents**       | Manage room members, browse templates, and configure models and instructions.       |
| **Tasks**        | Work through the epic board, review plans, approve runs, and inspect results.       |
| **Logs**         | Filter execution events and follow assignments, errors, and file changes.           |
| **Connectors**   | Choose the Ollama and manager defaults, connect Codex, and review diagnostics.      |

### Room Chat

![Room Chat showing the UI Designer’s checkout screenshot and the Project Shepherd’s QA handoff](docs/screenshots/room-chat.png)

Room Chat follows the selected room and workspace. Agents post when work starts
and finishes, and the feed shows reports, approvals, and screenshots captured
with available project tools. Completed standalone UX or UI changes can trigger
a QA handoff when an eligible reviewer is in the room.

- Type **@** or choose a teammate from **Room members** to send them a task.
  Eligible low-risk local read-only work can enter the execution queue directly.
  Hosted or writable work goes through the existing preparation and approval flow.
- Tag the **Project Manager** to ask for a status update or request a handoff.
  An explicit instruction such as “Assign the checkout review to Evidence
  Collector” creates a task for preparation. The manager can use recent
  messages to resolve a follow-up and can attach work to an available epic stage.
- Open **View task** from the reply to inspect the plan and approve execution.
  Manager replies show the model that answered.

### More screenshots

<details>
<summary>Studio dashboard</summary>

![Studio dashboard with the epic composer, agent activity, and current work](docs/screenshots/studio.png)

</details>

<details>
<summary>Agents and the template library</summary>

![Agents page showing the demo room’s roster and available templates](docs/screenshots/agents.png)

</details>

<details>
<summary>Tasks and the epic board</summary>

![Tasks page showing the Project Manager conversation, a completed checkout stage, and QA awaiting approval](docs/screenshots/tasks.png)

</details>

<details>
<summary>Execution logs</summary>

![Logs page showing task events and execution activity for the demo room](docs/screenshots/logs.png)

</details>

<details>
<summary>Connectors and model settings</summary>

![Connectors page showing the OpenCode connection, manager model selection, and Ollama diagnostics](docs/screenshots/connectors.png)

</details>

## Run and review an epic

1. Choose **Auto**, **Ollama**, or **Cloud** in the header. Auto follows the
   routing policy and agent preferences. Ollama keeps specialist inference
   local. Cloud requests a run through the connected Codex subscription.
2. Enter the goal in **Studio** and click **Submit task**. The Project Manager
   outlines the stages and assigns the first specialist. The specialist
   prepares a plan locally.
3. Open the subtask in **Tasks** and review its plan and scope. Approve the
   run when ready. Tasks with edit access require checkpoint consent.
4. Read the specialist’s report, changed files, and logs. The manager can
   assign verification or fixes based on each handoff. In the epic’s
   **Message the Project Manager** section, ask questions about progress or
   request another assignment while an eligible stage is open.
5. When the manager requests final review, choose **Approve and close epic**
   or send feedback to continue. For standalone work, use **Tasks → New task**.

Zarduk runs one specialist at a time across studios. Approved tasks wait for
the shared worker slot and start when eligible. A manager using the configured
free model or Ollama can answer chat while a hosted specialist is running.
Codex chat waits for the shared slot. The local Ollama service is shared by the
rooms.

Use **Auto-approve** in the header to approve pending and future routine work
in the selected room and workspace. It covers Codex manager routing, prepared
plans, and specialist runs. Writable runs still create a checkpoint. High-risk
changes and final epic sign-off require manual approval.

Task history shows reported usage, exit status, and available diffs.
**Clear history** hides eligible finished tasks and **Restore history** brings
them back. If a run is interrupted, review its logs and any partial edits
before retrying.

## Build a team and set workspace access

Use **+ New studio** to create an empty room or choose the **Godot game
development** preset after importing its required Agency Agents profiles.
Use **Agents → Available agents** to add team members. The library supports
profile previews, individual imports, and full-library updates.
[Agency Agents library guide](docs/AGENT_LIBRARY.md).

An agent instance belongs to one room and has its own model, permissions, skills,
and instruction revisions. Open **Instructions & configuration** to edit
`agent.md`, review changes, or restore a previous revision. Existing tasks
retain their original assignment snapshots.

- **Restricted tools** provides a constrained set of tools for work in the
  authorized project.
- **Project tools** enables file edits, terminal commands, and web access in the
  Docker worker. Use this mode with trusted projects and task instructions.
  Tools can reach paths mounted in the worker, and the selected project is its
  working directory.

Profiles guide agent behavior. Tool access, image or audio generation, and
validation capabilities come from the configured runtime and providers.

## Configure models and Codex

The header’s execution mode controls specialist tasks. The **Project Manager**
setting in **Connectors** selects Ollama or an available free hosted manager.
Enable **Use Ollama when the free manager is rate limited** to allow local
fallback during a provider cooldown.

To connect Codex, open **Connectors**, sign in to your ChatGPT subscription
through OpenCode, and select **Enable approved Codex tasks**. OpenCode keeps
its connection credentials in the private `opencode-data` Docker volume and
uses its own sign-in.

In **Studio World**, inspect a manager and open **Agent model**:

- **Default from Connectors** follows the selected Connector model for chat.
- An **Ollama** selection gives that manager a local chat model and sets the
  local model preference for planning.
- **Codex routing & chat** uses the connected subscription for chat replies.
  Epic planning and reviews configured for Codex request **Approve Codex
  routing**. Specialist execution has its own approval.

With the Connector default, initial epic planning uses the configured manager
and follow-up epic reviews use local Ollama. Local specialist planning also
uses Ollama, including before a hosted specialist run.

## Configuration and storage

Copy [`.env.example`](.env.example) to `.env` to customize the Compose setup.

| Variable                            | Default                             | Purpose                                        |
| ----------------------------------- | ----------------------------------- | ---------------------------------------------- |
| `STUDIO_PORT`                       | `4310`                              | Loopback port for the interface                |
| `WORKSPACE_PATH`                    | `./workspace`                       | Default workspace mounted by Compose           |
| `PROJECTS_ROOT`                     | `..`                                | Project library available in the folder picker |
| `OLLAMA_URL`                        | `http://host.docker.internal:11434` | Local Ollama endpoint from Docker              |
| `OLLAMA_MODEL` / `OPENCODE_MODEL`   | `qwen3.5:4b`                        | Default local models                           |
| `ROUTER_CONTEXT` / `CODING_CONTEXT` | `4096` / `16384`                    | Requested context budgets                      |
| `CODING_OUTPUT`                     | `2048`                              | Coding output budget                           |
| `TASK_TIMEOUT_MS`                   | `600000`                            | Whole-task timeout                             |

Tasks, conversations, plans, agents, and instruction revisions persist in the
`studio-data` volume. `npm run docker:down` stops the stack and preserves those
volumes. Local workspaces, environment overrides, credentials, and raw
verification captures are excluded by [`.gitignore`](.gitignore).

## Development and troubleshooting

```sh
npm ci
npm run check
docker compose --profile test run --build --rm e2e
```

- If Ollama appears offline, check installed models with
  `curl http://127.0.0.1:11434/api/tags` from the host.
- If hosted work is waiting, open the task to check its approval, dependencies,
  and queue status. An active specialist holds the worker slot.
- If Codex is signed out, check the ChatGPT subscription under **Connectors**.
- If the free manager is rate limited, review the cooldown and fallback setting
  under **Connectors**.
- For an unexpected task state, check **Logs** or run `docker compose logs -f studio`.

[Development setup](docs/DEVELOPMENT.md) ·
[Implementation history](docs/v3/implementation-status.md) ·
[Archived native Godot setup](docs/legacy/godot/README.md)
