# Archived game setup

The product now defaults to a general AI workspace. These files preserve the old
Godot-specific prompts, native validator, Compose override and verification scripts
as historical material. They are not part of normal startup or the active UI/test
suite. Runtime engine endpoints return an unavailable/retired response.

Copied game projects, the former sandbox (including its Git history/checkpoints),
and native validation snapshots/reports were moved, without deleting their files,
to `data/archive/godot-setup-2026-11-16/`. Its `manifest.json` lists original and
archive paths. That archive is private local data and excluded from Docker builds.
The original game repository outside Zarduk was not modified.

The database retains old tasks, frozen instructions, diffs and reports. Use
**Tasks/Runs/Logs → Show archived workspace history** to inspect them. Retrying or
approving old workspace tasks cannot target the new workspace implicitly.

Before the transition, a consistent database backup was saved inside the Docker
volume at `/data/before-general-workspace-final.sqlite`. The migration also saves
its prior organization configuration in `workspace:before-general:v1`. General
workspace migration is additive and does not rewrite historical task records.
