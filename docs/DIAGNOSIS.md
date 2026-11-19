# Measured diagnosis — 2026-11-15

## Environment and evidence

Apple M1 Pro, 16 GiB unified memory (Node `os.totalmem()`, CPU model and Ollama
server memory records agree). Ollama 0.40.16 runs the Qwen3.5 safetensors/nvfp4
model with its MLX/Metal runner; the installed Qwen3:8b is a different llama.cpp
backend. Godot is 4.7.2. Host OpenCode is 2.3.0; the existing Docker studio worker
is pinned to 1.19.5. No new model or engine was installed.

Read-only evidence came from `~/.ollama/logs/server.log`, the host OpenCode log,
and timing/model/token metadata in `~/.local/share/opencode/opencode.db`.
Credentials, session prompts and hidden reasoning were not copied into the report.
Conventional host OpenCode provider config files were absent in the inspected
locations; session metadata identifies `ollama/qwen3.5-16k:latest`, but does not
reconstruct its exact original timeout/options. No host v2 configuration was
silently overwritten. The studio repairs its own explicit v1 configuration.

## Direct Ollama benchmark before persistent changes

The script asks for LOCAL/LOCAL/CLOUD/CLOUD/CLOUD for five short routing tasks.
It records headers, first content/thinking, final timing/token metadata, correctness
and `/api/ps` context. Runtime options apply only to the benchmark requests.

| Request                                                 |    First answer |           Total | Result                                    |
| ------------------------------------------------------- | --------------: | --------------: | ----------------------------------------- |
| Untouched thinking behavior, cold, 180-token safety cap |            none |         8.404 s | 180 tokens of thinking; answer incomplete |
| 4K, thinking off, first/warm                            | 0.219 / 0.104 s | 0.631 / 0.522 s | all five correct                          |
| Actual 16K alias, first/warm                            | 2.952 / 0.094 s | 3.357 / 0.504 s | all five correct                          |
| Controlled reload: actual 4K                            |         2.827 s |         3.232 s | all five correct                          |
| Controlled reload: actual 8K                            |         2.772 s |         3.181 s | all five correct                          |
| Controlled reload: actual 16K                           |         2.013 s |         2.427 s | all five correct                          |

The first warm sweep requested 8K/16K but `/api/ps` continued to report the already
loaded 4K context. Those rows are **not** treated as evidence for actual 8K/16K.
The controlled reload sweep confirms each real allocation separately. No global
configuration or model definition was changed. Small samples, short prompts,
prefix caches and load order limit performance comparisons; these are not
large-context saturation or thermal endurance measurements. Generation was roughly
36–38 tokens/sec. The 16K alias and base model advertise the same parameter count
and quantization; their contexts/default parameters differ.

Raw data: [initial sweep](diagnostics/ollama-benchmark.json),
[16K alias](diagnostics/ollama-16k-alias.json),
[controlled reloads](diagnostics/ollama-context-reload.json).

## What explains the original symptoms

1. **Seven-minute classification / long first-token waits:** historical OpenCode
   assistant records used 6,683, 6,797 and 8,176 input tokens. First-token waits
   were 240.560, 110.241 and 22.066 seconds; corresponding turn totals were
   256.766, 113.114 and 36.619 seconds. The 110.241-second observation matches the
   reported 1:50. These are multiple agent turns, not a small direct classifier.
   The records do not independently reproduce the exact 7:31 wall-clock boundary.
   Large agent/tool/project prefixes and prefill are a supported explanation;
   model loading, request queuing and memory contention are additional possibilities.
   A 34.7-token/sec decode figure excludes most of that time. Default thinking is
   demonstrably unnecessary for routing, but its exact historical setting is unknown.
2. **Response-header timeout:** long recorded first-token waits make a short header
   timeout a plausible failure. An exact historical timeout stack was not found
   in the inspected retained logs and was not reproduced in direct tests. Routing
   now streams from native Ollama with a 45-second total deadline. The isolated
   worker has a configured provider timeout, a whole-run deadline, output cap,
   real cancellation and explicit errors. The host v2 example documents separate
   header/chunk/total timeouts; it is not claimed as host execution-tested.
3. **Extended Stopping:** logs show runner switches and one point with only
   2.2 GiB free. Later logs show an actual cancelled context. Controlled unloads
   completed quickly in this run, so the stuck state is not currently reproduced.
   The app avoids per-task daemon restarts/unloads and serializes its own inference.
   It cannot promise to fix upstream runner lifecycle faults or external clients.
4. **Repeated 4K compaction:** the default Ollama log shows 4,096 tokens, while
   observed OpenCode request prefixes exceeded 6,600 tokens before outputs. That
   is incompatible with comfortable 4K agent operation. The coding declaration
   stays at 16K with a 2K output budget, short bounded roles, fresh run sessions
   and at most eight agent steps. A direct short router needs neither coding
   tools nor agentic compaction. No evidence justifies reducing coding to 4K.
5. **Everything labelled LOCAL:** file location was a semantic error. The native
   routing prompt now explicitly defines inference location and uses structured
   provider/agent fields. Deterministic guards enforce the complex-task CLOUD
   defaults. They never authorize cloud execution. A conservative guard initially
   overmatched “not a multi-file system” in a live check; that narrow false positive
   was corrected and covered by a regression assertion.

## Repairs and boundaries

- Direct local schema-constrained classification with thinking off and bounded output.
- Native Ollama inference stays on macOS; no duplicate inference container.
- One lease for the studio's manager/chat/coding calls; no automatic paid fallback.
- Version-correct, studio-owned OpenCode configuration; host v2 remains untouched.
- Separate specialists, provider recommendations, local edit approval, cloud
  handoff approval and actual execution state.
- Actual Godot import checks on isolated snapshots. Full game test suites and
  human gameplay verification have not been run as part of this infrastructure task.
- Prepared Codex adapter only. CLI metadata/help was inspected; no hosted model
  request was made and automated cloud execution remains unverified.

Protocol references: [Ollama chat](https://docs.ollama.com/api/chat),
[context verification](https://docs.ollama.com/context-length),
[OpenCode configuration](https://opencode.ai/docs/config/),
[Godot command line](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html).
