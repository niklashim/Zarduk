import { execFile } from "node:child_process";
import { promisify } from "node:util";

// Authentication metadata only. Never return raw CLI output: API-key login status
// may include a credential hint. This does not contact a model or execute a task.
export async function codexStatus(run = promisify(execFile)) {
  const checkedAt = new Date().toISOString();
  let version;
  try {
    const result = await run("codex", ["--version"], {
      timeout: 5000,
      maxBuffer: 16384,
    });
    version =
      /codex-cli\s+[\w.+-]+/.exec(result.stdout)?.[0] || "Codex CLI installed";
  } catch {
    return {
      version: null,
      authentication: {
        status: "unavailable",
        checkedAt,
        error:
          "Codex CLI is unavailable to the connector. Install the host CLI or rebuild the Docker connector.",
      },
      mode: "handoff_only",
      executionVerified: false,
    };
  }
  let output = "";
  let failed = false;
  try {
    const result = await run("codex", ["login", "status"], {
      timeout: 5000,
      maxBuffer: 16384,
    });
    output = `${result.stdout || ""}\n${result.stderr || ""}`;
  } catch (e) {
    failed = true;
    output = `${e.stdout || ""}\n${e.stderr || ""}`;
  }
  const signedOut =
    /not logged in|not authenticated|no (?:stored |valid )?(?:credentials|session)/i.test(
      output,
    );
  const signedIn = !failed && /logged in using/i.test(output);
  return {
    version,
    authentication: {
      status: signedOut
        ? "not_authenticated"
        : signedIn
          ? "authenticated"
          : "unknown",
      ...(signedIn
        ? {
            method: /logged in using chatgpt/i.test(output)
              ? "ChatGPT"
              : /api key/i.test(output)
                ? "API key"
                : "CLI session",
          }
        : {}),
      checkedAt,
      ...(!signedIn && !signedOut
        ? {
            error:
              "Could not verify CLI authentication. Check login status in the selected connector.",
          }
        : {}),
    },
    mode: "handoff_only",
    executionVerified: false,
  };
}
