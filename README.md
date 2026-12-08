# Zarduk

Zarduk is a local-first workspace for coordinating AI agents across coding,
design, research, and QA. Give each studio a team and a project folder, submit
single tasks or multi-stage epics, and follow assignments, approvals, and results from the
dashboard, the pixel office, or Room Chat.

- **Runs on your own models.** Local tasks use Ollama; Zarduk sizes the model's
  context window automatically, and `npm run doctor` recommends a setup that fits
  your computer. Codex and Claude are optional.
- **Specific agents for specific projects.** Start a studio with a Project
  Manager, Developer and QA Tester, get specialists suggested from the project
  folder, or pick from 300+ agent profiles tagged by size for local or cloud
  models.
- **You stay in control.** Every run needs your approval (or a safe
  auto-approve level), writable runs are checkpointed and can be reverted, and a
  notification history keeps track of what waits for you.

![Studio World with a six-agent Web Shop team at their desks, three tasks waiting for approval on the task board, and the Ollama and OpenCode stations](docs/screenshots/studio-world.png)

## Quick start

Zarduk runs in Docker; the local model runs in Ollama on your computer. Setup
takes about ten minutes, most of it the model download and the first build.

### 1. Install the prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker
  Engine with Compose on Linux), running.
- [Node.js](https://nodejs.org/) 24 or newer and Git.
- [Ollama](https://ollama.com/download), running. Check it with
  `curl http://127.0.0.1:11434/api/version`.

### 2. Get the code

```sh
git clone https://github.com/niklashim/Zarduk.git zarduk
cd zarduk
```

A source archive works too. You don't need `npm install`: Docker installs the
application's dependencies during the build.

### 3. Pull a model

Local tasks need a model that supports tool calls. The default is
`qwen3.5:4b`, which suits most laptops:

```sh
ollama pull qwen3.5:4b
```

On a computer with more memory you can also pull a larger tool-capable model.
The doctor in the next step tells you which of your installed models fit, and
picks the largest one that does.

### 4. Size it to this computer with the doctor

```sh
npm run doctor                 # look only: hardware, installed models, recommendation
npm run doctor -- --apply      # measure speed and write the settings to .env
```

The doctor reads your RAM and GPU, works out how much memory Ollama can use,
and recommends a model, a context window, an output limit and timeouts. It
only chooses among models you have pulled; it never downloads one. With
`--apply` it runs one test request to measure speed, creates the
context-pinned variant of the model, and writes `OLLAMA_MODEL`,
`OPENCODE_MODEL`, `CODING_CONTEXT`, `CODING_OUTPUT`, `LOCAL_MEMORY_BUDGET_GB`
and the two timeouts to `.env` (created from `.env.example` if you have none).

What its messages mean:

- **"is not installed in Ollama"**: pull that model (step 3), or pull another
  and run the doctor again.
- **"No installed tool-capable model fits"**: pull a smaller model, such as
  `qwen3.5:4b`.
- **"No supported GPU detected"**: tasks run on the CPU and take several
  minutes each; stay with a 4B model or smaller.
- **"Only N% of the model is on the GPU"**: the model is too large for the
  context chosen; pick a smaller model.

This step is optional. Without it Zarduk uses `qwen3.5:4b` with a 16K context
and default timeouts, and still pins the context window itself. See
[Size the local model to your computer](#size-the-local-model-to-your-computer)
for the details.

### 5. Start Zarduk

```sh
npm run docker:up
```

This prepares `workspace/` (a default project folder with its own Git
repository, a starter `AGENTS.md` and a `.gitignore`, each created only if
missing), then builds and starts the Studio and OpenCode worker containers.
The first build takes a few minutes. Run the same command again after changing
`.env` or updating the code. `npm run docker:down` stops everything and keeps
your data.

### 6. Open it and check the connection

Open **http://127.0.0.1:4310**. The header should show a green dot next to
your model and next to OpenCode. **Settings & Connectors → Local LLM** shows
the context window tasks really get and whether the model fits on the GPU. If
Ollama shows as offline or the model as missing, see
[Development and troubleshooting](#development-and-troubleshooting).

### 7. First run

1. Keep the header on **Local**. In **Studio**, the quick guide adds a
   Developer and a QA Tester next to the Project Manager.
2. Open **Settings & Connectors → Project guidance** and choose **Draft from
   project files** to give the agents a starter `AGENTS.md`, then save it.
3. Under **Settings → Working without you**, decide what happens to finished
   work: commit it, hold it for your review, or leave it uncommitted. The
   default commits each finished task's files to the checked-out branch.
4. In **Studio**, type a small request in **Quick task**, such as “Add a
   CONTRIBUTING.md that explains how to run the tests”, open it under **Tasks**,
   review the assignment and choose **Approve, checkpoint & run locally**.
5. Follow it in **Tasks** or **Logs**, read the result in **Files & Editor**,
   and see the commit in **History**.

To work on your own project instead of `workspace/`, use **Open project
folder…** in the workspace dropdown (see below).

### 8. Optional: Cloud models and notifications

- **Codex (ChatGPT subscription):** **Settings & Connectors → Codex**, sign
  in, then **Enable approved Codex tasks**. Switch the header to **Cloud** to
  use it.
- **Claude:** **Settings & Connectors → Claude → Sign in with Claude**, for
  drafting task briefs.
- **Slack or Teams:** **Settings & Connectors → Settings → Slack and Teams**,
  to get a message when work finishes or waits for you.

Details are under [Configure model providers](#configure-model-providers) and
[Settings](#settings).

### Notes for specific setups

On Linux with Docker Engine, Ollama must listen on an address the containers
can reach: start it with `OLLAMA_HOST=0.0.0.0` (and keep port 11434 closed to
other machines). Compose maps `host.docker.internal` to the host for you.

If you want to limit which projects the worker can reach, copy `.env.example` to `.env` before starting and set `PROJECTS_ROOT` to a dedicated directory of trusted projects.

If you start the containers directly with `docker compose up --build -d`, the worker creates its authentication token in the private `worker-auth` volume on first boot. Studio reads it from a read-only mount. The npm startup command also prepares the workspace guidance files, Git repository, and optional host bridge. For an installation stuck on a missing `/bridge/token`, update the checkout and rerun `docker compose up --build -d`; existing Studio and OpenCode data volumes can stay in place.

Use **Open project folder…** in the workspace dropdown to browse the mounted
project library. The default library is the parent directory of this
repository. Set `PROJECTS_ROOT` to an absolute host path, such as
`/Users/yourname`, to browse that directory and paste absolute paths into the
picker. To browse across the host filesystem, set `PROJECTS_ROOT=/`. Docker
Desktop must allow sharing the chosen location. The OpenCode worker has
read/write access to the mount within the permissions Docker and the host
provide. Use a narrower mount when you only need a specific set of folders.

To work on a folder anywhere else on your Mac without mounting a whole
directory tree, open the **Folders on this Mac** tab in the same picker. It
needs the host bridge: run `npm run host:bridge` in a Terminal from this
folder and keep it open. Browse to a folder (or use **Choose in Finder…**) and
select **Share and open**. The bridge mounts only that folder, read-only for
Studio and read/write for the OpenCode worker, at
`/host-projects/<name>-<hash>`, by writing a generated `compose.override.yaml`
and restarting the containers (about 10–20 seconds). **Remove** unmounts it
again; the files stay where they are. The bridge refuses the whole disk, your
home folder itself, system folders, `~/Library`, hidden folders such as
`~/.ssh`, symlinks, and any folder containing this repository. Shared folders
are listed in `data/host-bridge/shared-folders.json`. If you already keep your
own `compose.override.yaml`, the bridge leaves it untouched and reports that
instead.

After changing `PROJECTS_ROOT`, run `npm run docker:up` to apply the mount.
Previously registered folders are tied to their original mount. Select them
again if you change the root. Projects stay in their original locations, and
each task keeps the room and workspace selected when it was submitted.

Writable tasks still require checkpoint consent. Zarduk uses the containing
Git repository to checkpoint changes within the selected folder. For folders
outside a Git repository, the first approved writable run initializes Git in
the selected folder.

## Size the local model to your computer

Local tasks that stall, loop or hit **Task timeout exceeded** are usually caused
by the model’s context window, not its speed. Every OpenCode step sends its
instructions, tool definitions, the task and the files read so far through
Ollama’s OpenAI-compatible API; the first request alone is about 3.3K tokens
(~2.1K of tool definitions, ~0.5K of OpenCode’s system prompt, the rest the
agent profile and task; measure your own setup with `npm run measure:context`),
and it grows as the agent reads files. That API ignores per-request context
sizes. Unless the model pins `num_ctx` in
its Modelfile, Ollama loads it with the server default (often 4,096 tokens) and
silently drops the start of the prompt, including the instructions.

Zarduk handles this automatically. When Studio and the OpenCode worker start,
and whenever you choose a model, Zarduk creates a variant of each tool-capable
model with the `CODING_CONTEXT` window pinned, for example
`qwen3.5:4b` → `qwen3.5:4b-16k`. It then runs every local request through that
variant. Variants share the original weights, so they use no extra disk, and
the model pickers keep showing the original names. A model pulled after the
worker started is prepared when you first use it, and the worker restarts
itself once idle to register it. Set `OLLAMA_PIN_CONTEXT=false` to turn this
off.

To size the model, context and timeouts to your computer, run the doctor from
this folder. It needs only Node.js and doesn’t depend on Docker:

```sh
npm run doctor                 # scan hardware and Ollama, recommend a setup
npm run doctor -- --probe      # also measure speed and size the timeouts
npm run doctor -- --apply      # write the recommendation to .env
npm run docker:up              # recreate the containers with the new settings
```

The doctor reads your RAM, GPU or Apple unified memory, and installed models. It
then picks a tool-capable model and the largest context window that fits
comfortably (16K minimum, 32K on GPUs). With `--apply` it writes `OLLAMA_MODEL`,
`OPENCODE_MODEL`, `CODING_CONTEXT`, `CODING_OUTPUT`, `TASK_TIMEOUT_MS` and
`MANAGER_TIMEOUT_MS` to `.env`. With `--probe`, the timeouts come from the
measured prompt and generation speed. It also prints the Ollama server
variables for your platform, such as `OLLAMA_NUM_PARALLEL=1`,
`OLLAMA_KEEP_ALIVE=30m` and `OLLAMA_FLASH_ATTENTION=1`.

**Settings & Connectors → Local LLM** shows the context window each task really
gets, and flags a model that only partly fits on the GPU.

## Tour the app

These screenshots use a demo workspace. The tasks, chat, and connection
statuses illustrate the interface.

| Section                   | What you can do there                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Studio**                | Submit a task or epic and filter current work by status or review needs.                                    |
| **Studio World**          | See each agent at its own desk, the model stations, and a task board showing what waits for you.            |
| **Room Chat**             | Follow agent updates, tag teammates, and ask the Project Manager to hand off work.                          |
| **Agents**                | Manage room members, browse the agent library by category and size, and configure models and instructions.  |
| **Tasks**                 | Work through the epic board, approve stages, inspect results, and revert a task's changes.                  |
| **History**               | See the project's Git commits and branches as a graph, with the tasks tied to each commit and its diff.     |
| **Files & Editor**        | Read the README and docs rendered (with Mermaid diagrams), browse the project's files and make quick edits. |
| **Logs**                  | Filter events by agent, task, type, time or text, show problems only, load older history and download it.   |
| **Settings & Connectors** | Theme, notifications, project guidance (`AGENTS.md`), and setup for OpenCode, Codex, Claude and Ollama.     |

The bell in the header keeps a history of approvals, epic sign-offs and
suggestions you closed. Hover over a control for two seconds to see what it
does.

### Room Chat

![Room Chat in the Web Shop room: the Frontend Developer, QA Tester and UI Designer each report a task ready for owner approval](docs/screenshots/room-chat.png)

Room Chat follows the selected room and workspace. Agents post when work starts
and finishes, and the feed shows reports, approvals, and screenshots captured
with available project tools. Outside the single-task workflow, completed standalone UX or UI changes can trigger
a QA handoff when an eligible reviewer is in the room.

- Type **@** and press **Tab** to complete an agent name, or choose a teammate
  from **Room members** to send them a task.
  Eligible low-risk local read-only work can enter the execution queue directly.
  Hosted or writable standalone chat assignments use the single-task approval flow.
- Tag the **Project Manager** to ask for a status update or request a handoff.
  An explicit instruction such as “Assign the checkout review to Evidence
  Collector” creates a task for scope review. The manager can use recent
  messages to resolve a follow-up and can attach work to an available epic stage.
- Epics and tasks have separate ID sequences for each project folder, such as
  `EPIC-the_room-001` and `TASK-the_room-003`. Type **#** followed by an epic
  title or ID and press **Tab** to insert a link. Typing `epic-1` also refers to
  epic `001` in the current room and workspace. Try “How is epic-1 going?”
- Open **View task** from the reply to inspect the scope and approve execution.
  Manager replies show the model that answered.

### More screenshots

<details>
<summary>Studio dashboard</summary>

![Studio dashboard with the quick task and epic composers and current work](docs/screenshots/studio.png)

</details>

<details>
<summary>Agents and the template library</summary>

![Agents page with the room's team and the agent library with size tags](docs/screenshots/agents.png)

</details>

<details>
<summary>Tasks and the epic board</summary>

![Tasks page listing three tasks awaiting approval](docs/screenshots/tasks.png)

</details>

<details>
<summary>Git history</summary>

![History page with a commit graph of branches and merges, task chips on the commits an agent made, and the diff of the selected commit](docs/screenshots/history.png)

</details>

<details>
<summary>Files & Editor: the README, rendered</summary>

![Files & Editor showing the project's folder tree and its README rendered with a Mermaid architecture diagram and a table](docs/screenshots/files.png)

</details>

<details>
<summary>Files & Editor: the code editor</summary>

![Files & Editor with a TypeScript file open in the editor with syntax highlighting and line numbers](docs/screenshots/editor.png)

</details>

<details>
<summary>Execution logs</summary>

![Logs page with filters for agent, task, type and time, and each event showing its agent and task](docs/screenshots/logs.png)

</details>

<details>
<summary>Settings & Connectors</summary>

![Settings & Connectors with themes, agent library and notification settings](docs/screenshots/connectors.png)

</details>

## Choose a workflow

In Studio, expand **Which workflow should I use?** for a short guide. Under **Current work**, select **Needs review** to find pending approvals and epics awaiting sign-off. Open a standalone task in **Tasks** to read its specialist report.

Use the **Quick task** panel for a focused request such as “Move the toolbar below the title.” Type **@** and choose a specialist with **Tab** or a click to assign the task directly. Without a tag, the manager assigns one specialist. Review the original request and permissions, then the specialist makes the change and checks it in the same run. This skips the separate planning call and automatic QA ticket. You can still request a second opinion in Room Chat.

Select **Review a plan first** to review proposed steps and validation before execution. Use the **Epic** panel for work that needs coordinated assignments and manager review between stages.

## Run and review an epic

1. Choose **Local** for Ollama or **Cloud** for the connected Codex subscription in the header. A fresh workspace starts with a Project Manager. The quick guide adds a Developer and a QA Tester in one click, or opens the agent library.
2. In Studio’s **Epic** panel, enter the goal and click **Start epic**. The Project Manager
   outlines the stages and assigns the first specialist with a concrete brief.
   Each stage also receives the previous stage’s report and changed files.
3. The epic view shows the stage that's **Ready for your review** with its
   brief, specialist and access. Choose **Approve and run** there, or open it in
   **Tasks** for details. Tasks with edit access save a checkpoint first.
4. Read the specialist’s report, changed files, and logs. The manager can
   assign verification or fixes based on each handoff. In the epic’s
   **Message the Project Manager** section, ask questions about progress or
   request another assignment while an eligible stage is open.
5. When the manager requests final review, choose **Approve and close epic**
   or send feedback to continue. Use **Reopen epic** on a closed epic to send
   more feedback. For standalone work, use **Tasks → New task**.
6. If a stage stops (cancelled, interrupted or failed before it started), choose
   **Retry this stage** to run the same brief with the same specialist, or
   **Resume epic** to let the Project Manager decide. **Delete epic** removes it
   from Tasks and cancels its pending subtasks; **Restore history** lets you
   review the cancelled epic, its completed work, and its logs.

Zarduk runs one specialist at a time across studios. Approved tasks wait for
the shared worker slot and start when eligible. While a hosted (Cloud)
specialist runs, the local model stays free for routing, planning, manager
reviews and chat. Already-routed requests are assigned even while the local
model is busy, so you can review and approve the next task during a long run.
The local Ollama service is shared by the rooms.

Use **Auto-approve** in the header to approve pending and future work in the
selected room and workspace. It starts at **Safe · local read-only**, which
approves only local runs that can't change files, so nothing leaves your
computer without you. Choose **All routine work** to also approve Codex manager
routing, cloud runs and workspace edits. Writable runs still create a
checkpoint. High-risk changes and final epic sign-off always need you.

Task history shows reported usage, exit status, and available diffs. Use
**Revert changes…** on a finished task to restore the files it changed from its
pre-run checkpoint (files it added are removed; nothing else is touched). The
current state is saved as a checkpoint first, and a revert is refused if a later
task changed the same files.
When a task finishes, Zarduk commits the files it changed on the branch that is
checked out, with the task ID in the message, so agents can keep working
without waiting for you. The commit holds only that task's files, runs no
repository hooks and is never pushed. Check **Review commits before they are
made** under History to hold finished changes there until you choose **Commit**
or **Don't commit**, or pick **Don't commit** under Settings to keep the old
behaviour and commit yourself.

Under **History → Commit options** you can set two things per project. **Run
this before each commit** takes a command such as `npm test`; it runs in the
project folder inside the worker, and if it fails the changes are not committed
and wait under History with the command's output. **Give each epic its own
branch** commits an epic's stages to `zarduk/epic-…`, started from the branch
you are on, and merges it back with a merge commit when you approve and close
the epic. If that merge conflicts it is undone and left for you. Reverting a
task whose work was committed also commits the revert.

**History** shows the Git history of the selected project as a graph: commits,
branches, tags and merges, newest first, with a filter for message, author,
file, hash or task. Select a commit to see its files and diff. Zarduk ties tasks to commits in
three ways: a solid chip when Zarduk made the commit for the task or its message names the task or epic (for
example `TASK-the_room-003`), a dashed chip on the first commit after the task
finished that includes files it changed, and a grey chip on the commit the task
started from. Uncommitted changes are listed at the top with the finished tasks
that no commit includes yet. To make the link exact, put the task ID in your
commit message. The view is read-only.

**Clear history** hides eligible finished tasks and **Restore history** brings
them back. If a run is interrupted, review its logs and any partial edits
before retrying.

## Build a team and set workspace access

Use **+ New studio** to create a room for a project folder. The **General**
starting team adds a Project Manager, a Developer and a QA Tester. Zarduk
also looks at the project folder's marker files (`package.json` dependencies,
`Dockerfile`, `go.mod`, CI workflows, a `docs` folder and so on) and suggests
matching compact specialists, such as a Frontend Developer for a React app.
Choose **Empty** to pick every agent yourself. Use **Agents → Available agents** to
add more team members. The library supports profile previews, individual
imports, and full-library updates.
[Agency Agents library guide](docs/AGENT_LIBRARY.md).

Every profile in the library carries a size tag, because a profile is added to
each task the agent runs:

| Tag                       | Profile size      | Use it with                                     |
| ------------------------- | ----------------- | ----------------------------------------------- |
| **Tiny · 4–8K models**    | up to ~150 tokens | Very small models (~0.5B–3B), chat and analysis |
| **Local · compact**       | ~150–1.5K tokens  | Any local model, leaves the most room for files |
| **Local · 16K**           | ~1.5K–2.5K tokens | 16K local models                                |
| **Large · 32K+ or Cloud** | over 2.5K tokens  | Larger local contexts or Cloud                  |

**Local (compact)** holds short profiles written for local models: Project
Manager, Developer, QA Tester, Code Reviewer, Frontend and Backend Developer,
DevOps Engineer, Technical Writer, UI Designer and Security Reviewer. Use the
**Profile size** filters in the library, or **Settings & Connectors → Agent
library shows**, to see only local-friendly or only cloud-sized profiles. On
local runs, Zarduk trims a
long profile to about 15% of the context window (code examples go first).
It never trims your project’s `AGENTS.md` or attached skills, which take
precedence over the profile. The Project Manager sees a short summary of each
agent, not the full profile, so routing stays fast on small models.

**Tiny (very small models)** holds 11 profiles of about 100 tokens each, written
as a few numbered steps: Tiny Project Manager, Summarizer, Code Explainer,
Commit & Changelog Writer, Doc Drafter, Test Drafter, Bug Triager, Diff
Reviewer, Namer, Translator and UI Copywriter. OpenCode's first request is
about 3.3K tokens before any files, and the reply needs ~2K more, so 8K is the
practical minimum for OpenCode tasks (small, focused ones) and 16K is
comfortable; a 4K model can't run them. Tiny models work well for Project
Manager chat and routing and for the read-only **Ollama analysis** execution
tool, which sends the task straight to Ollama without tools.

When the header is on **Local** but a room's agents use large profiles,
Zarduk offers to switch them to their compact local editions (a Frontend
Developer becomes the compact Frontend Developer, for example). On **Cloud**
it offers the reverse, back to the full library profiles. Agents keep their
name, model, permissions and history, and edited instructions are only
replaced if you confirm it.

Every agent in a project reads the project's `AGENTS.md` before its own
profile, and it takes precedence over the profile. Edit it in **Settings &
Connectors → Project guidance**: conventions, commands to run, things to avoid.
Agents read the first 12,000 characters. Saving never overwrites a version
changed elsewhere in the meantime. When the file is empty, **Draft from project
files** fills in the test, lint and build commands found in the folder
(`package.json` scripts, a `Makefile`, Python, Go, Rust, Maven or Gradle
markers) and a few short rules. It uses no model, and nothing is saved until
you review it and choose **Save AGENTS.md**.

Agents also help keep `AGENTS.md` current. An agent may end its report with a
`PROJECT NOTES:` section of up to two lasting facts, such as a command that
works or where something lives. Zarduk lists new ones under **Project guidance
→ Suggested by your agents**; **Add to AGENTS.md** puts the line under a
“Learned from tasks” heading and **Dismiss** drops it, and neither is suggested
again. Agents can't edit `AGENTS.md` themselves. Turn the suggestions off under
**Settings → Working without you**.

**Files & Editor** opens on the project's README, rendered with tables, images from the
project and Mermaid diagrams, and lists every file in a folder tree. Links
between documents open in place. Images hosted on other sites are not loaded.
Any text file up to 1 MB opens in a code editor with syntax highlighting, line
numbers and search (Ctrl/Cmd+F); **Save** (or Ctrl/Cmd+S) writes it through the
worker and is refused if the file changed since you opened it or while an agent
is working in the project. **New file…**, **Rename** and **Delete** work on
single files inside the project; a rename never overwrites another file. Your
edits are not committed for you. Credential
files such as `.env` and the `.git` folder are not shown.

An agent instance belongs to one room and has its own model, permissions, skills,
and instruction revisions. Open **Instructions & configuration** to edit
`agent.md`, review changes, or restore a previous revision. Existing tasks
retain their original assignment snapshots.

Each agent has one of three access levels (**Agents → Instructions &
configuration**):

- **Read only:** reads the project; no terminal, no file edits.
- **Read + run commands:** can run tests, builds and linters in the Docker
  worker but has no edit tools. Commands can still change files, so these runs
  always save a checkpoint first and need your consent like edits do. QA
  Testers, Code Reviewers and Security Reviewers get this in project rooms.
- **Read, edit and run commands:** full project tools: file edits, terminal
  and web access in the Docker worker. Use it with trusted projects.

Project rooms give specialists edit access and reviewers "read + run commands";
the Project Manager always stays read-only because it only coordinates. In
restricted rooms everyone is read-only. Tools reach paths mounted in the
worker, and the selected project is the working directory.

Profiles guide agent behavior. Tool access, image or audio generation, and
validation capabilities come from the configured runtime and providers.

## Configure model providers

The header selects the provider for new room messages and tasks. Local is the initial choice. Cloud uses the subscription. When a Cloud task hits the provider usage limit it stops and waits for you, unless you turn on **Settings & Connectors → Settings → Continue on the local model when Cloud runs out**. With that on, the task carries on with the selected local model, an agent with a large library profile uses its compact local edition for that run, and a run that had already started work continues from the files as they are. The option is off by default.

To connect Codex, open **Settings & Connectors → Codex**, sign in to your ChatGPT subscription
through OpenCode, and select **Enable approved Codex tasks**. OpenCode keeps
its connection credentials in the private `opencode-data` Docker volume and
uses its own sign-in.

To connect Claude, open **Settings & Connectors → Claude** and select **Sign in with
Claude**. Sign in to your Claude Console account in the browser tab that opens,
approve access, and paste the code shown back into Studio. From a terminal,
`npm run claude:login` does the same (`claude:status` and `claude:logout` check
or remove it). Anthropic’s own CLI performs the sign-in and keeps the
credentials in the private `claude-auth` Docker volume. Usage is billed to your
Console account at API rates. Claude Pro and Max subscriptions can’t be used by
third-party apps. Instead of signing in, you can set `ANTHROPIC_API_KEY` in
`.env`, which takes precedence. Claude drafts task briefs: generating one sends
the text you enter to Anthropic, and you can open the result in the task editor
to choose a specialist and review it before submission. `ANTHROPIC_MODEL`
overrides the default model, `claude-haiku-5-5`. For native development, install
the CLI (`brew install anthropics/tap/ant`) and run `ant auth login`.

In **Studio World**, inspect an agent and choose its **Local model** to override the studio’s Ollama model. Specialist plan preparation uses Ollama. The header controls routing, manager chat and specialist execution. Cloud manager routing and specialist execution have separate approvals.

## Settings

**Settings & Connectors → Settings** holds per-browser preferences:

- **Theme:** Original (purple), Graphite, Slate, Charcoal or Forest. The whole
  interface, including the Studio World room, follows it.
- **Agent library shows:** all profiles, only local-friendly ones, or only full
  profiles for Cloud.
- **Notifications:** a browser notification when something waits for you while
  the tab is in the background. The bell's history works either way.
- **Working without you:** whether finished tasks are committed, and whether
  Cloud work continues on the local model at a usage limit (this covers
  specialist runs and the Project Manager; off by default).
- **Slack and Teams:** paste an incoming webhook address for a channel or
  chat to get a message when a task finishes, fails or waits for you. For
  Slack, create an app at api.slack.com/apps, turn on Incoming Webhooks and add
  one for the channel or your own direct message; a member ID makes the message
  mention you. For Teams, use ⋯ → Workflows → “Post to a channel when a webhook
  request is received” on the channel or chat. Messages carry the task's title,
  ID, agent and outcome, never prompts, reports or file contents. The address
  is kept in Studio's database and is not shown again; only Slack's and
  Microsoft's webhook hosts are accepted.

**Project guidance** edits the selected project's `AGENTS.md` (see above).

## Configuration and storage

Copy [`.env.example`](.env.example) to `.env` to customize the Compose setup.

| Variable                                | Default                             | Purpose                                                  |
| --------------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| `STUDIO_PORT`                           | `4310`                              | Loopback port for the interface                          |
| `WORKSPACE_PATH`                        | `./workspace`                       | Default workspace mounted by Compose                     |
| `PROJECTS_ROOT`                         | `..`                                | Project library available in the folder picker           |
| `OLLAMA_URL`                            | `http://host.docker.internal:11434` | Local Ollama endpoint from Docker                        |
| `OLLAMA_MODEL` / `OPENCODE_MODEL`       | `qwen3.5:4b`                        | Default local models                                     |
| `ROUTER_CONTEXT` / `CODING_CONTEXT`     | `4096` / `16384`                    | Requested context budgets                                |
| `CODING_OUTPUT`                         | `2048`                              | Coding output budget                                     |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | Unset / `claude-haiku-5-5`          | Claude without signing in / model override               |
| `TASK_TIMEOUT_MS`                       | `600000`                            | Whole-task timeout                                       |
| `MANAGER_TIMEOUT_MS`                    | `240000`                            | One Project Manager or routing generation                |
| `OLLAMA_KEEP_ALIVE`                     | `30m`                               | How long the model stays loaded after Zarduk's own calls |
| `OLLAMA_PIN_CONTEXT`                    | `true`                              | Run context-pinned variants of local models              |
| `LOCAL_MEMORY_BUDGET_GB`                | `8`                                 | Memory loaded local models may use at once               |

Tasks, conversations, plans, agents, and instruction revisions persist in the
`studio-data` volume. `npm run docker:down` stops the stack and preserves those
volumes. Local workspaces, environment overrides, credentials, and raw
verification captures are excluded by [`.gitignore`](.gitignore).

## Sharing a checkout

Share the Git repository link or a source archive of the commit you want to send. Each installation creates its own workspace, database, and bridge token. To review exactly what will ship, use `git status --short --untracked-files=all` before committing, then `git ls-tree -r --name-only HEAD`. To export that commit, run `git archive --format=zip --output=../zarduk-source.zip HEAD`. A zip of the whole working folder also includes local files that Git ignores.

## Development and troubleshooting

```sh
npm ci
npm run check
```

`npm run check` runs the unit and integration tests, type check and build;
GitHub Actions runs the same checks, plus formatting and a Docker image build,
on every push to `main` and every pull request.

The browser suite exercises task creation, approvals, and configuration, so
never run it against the Studio you work in. `npm run test:e2e:isolated` builds a
throwaway stack, runs the suite and removes everything afterwards. Some checks
require specific model or account fixtures. See
[development setup](docs/DEVELOPMENT.md).

- If Ollama appears offline, check installed models with
  `curl http://127.0.0.1:11434/api/tags` from the host.
- If hosted work is waiting, open the task to check its approval, dependencies,
  and queue status. An active specialist holds the worker slot.
- If local tasks stall or time out, run `npm run doctor -- --probe` and check
  **Settings & Connectors → Local LLM** for the context window and GPU fit.
- If Codex is signed out, check the ChatGPT subscription under **Settings &
  Connectors**.
- If the free manager is rate limited, review the cooldown and fallback setting
  under **Settings & Connectors**.
- For an unexpected task state, check **Logs** or run `docker compose logs -f studio`.

[Development setup](docs/DEVELOPMENT.md)
