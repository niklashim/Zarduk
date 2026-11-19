# Example Godot tasks and routing

## Small / local candidate
- Draft eerie NPC dialogue variants in a data file.
- Review one GDScript file for suspicious null access (read-only).
- Explain a scene hierarchy or propose test cases.

## Cloud candidate (approval required)
- Repair sleep interaction targeting across the apartment scene.
- Implement auto-storage of groceries after returning from the store.
- Add a progressive uncanny humanoid transformation system.
- Refactor outdoor NPC pathfinding, dialogue triggers, and snow effects.

## Validation task
- Detect Godot executable and version.
- Run supported headless project validation in the selected project root.
- Capture real stdout, stderr, exit code and duration.
- Report failures with file locations; do not mark a feature verified solely because scripts parse.

## Routing policy example
- Local by default for analysis, dialogue and single-file review.
- Cloud recommendation for cross-file edits, complex bugs or failed local attempts.
- Require explicit cloud approval; no silent API fallback.
- Cap local retries; no endless loops.
- One code writer per Git working tree; QA may be read-only.
