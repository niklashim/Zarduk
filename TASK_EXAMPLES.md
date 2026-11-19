# Example workspace tasks

LOCAL uses Ollama inference. Choose a configured agent, model, executor and workspace
scope before submitting work. New agent instances start read-only.

- Summarize README.md and identify one unclear instruction.
- Review the selected source file for a small bug without modifying it.
- Draft a concise project implementation checklist.
- Explain the supplied infrastructure configuration using read-only analysis.
- With workspace edits explicitly enabled: make one small, scoped code change.

For complex work, the manager may recommend CLOUD:

- Investigate a multi-file authentication regression.
- Design a coordinated data migration across several services.
- Review a broad architecture change with dependencies and rollback requirements.

Cloud recommendations wait for owner approval. Codex currently prepares a reviewed
CLI handoff; it does not execute from the dashboard. Remote infrastructure mutations,
SSH access, production deployment and secret access are unavailable.
