import { spawn, type ChildProcess } from "node:child_process";
import { fail } from "./organization.js";

// Browser sign-in for a Claude Console account, driven through Anthropic's own
// CLI (`ant auth login --no-browser`): it prints an authorize link and reads
// the code back from the terminal. Studio relays the link to the dashboard and
// the pasted code back to the CLI. Tokens stay in the CLI's profile directory,
// which the Anthropic SDK reads directly; Zarduk never reads, logs or returns
// them, nor the CLI's raw output.

type Launch = typeof spawn;
type Session = {
  child: ChildProcess;
  url?: string;
  exited: boolean;
  code?: number | null;
};
let session: Session | undefined;
const LINK = /https:\/\/[^\s"'<>]+/;
const missingCli =
  "The Anthropic CLI (ant) is not available to Studio. Rebuild with npm run docker:up, or for native development install it with: brew install anthropics/tap/ant";

export function claudeLoginState() {
  return session && !session.exited
    ? { pending: true, url: session.url }
    : { pending: false };
}

export function cancelClaudeLogin() {
  if (session && !session.exited) session.child.kill("SIGTERM");
  session = undefined;
}

export async function startClaudeLogin(launch: Launch = spawn) {
  if (process.env.ANTHROPIC_API_KEY?.trim())
    fail(
      "Studio is using ANTHROPIC_API_KEY from .env. Remove it and restart Studio to sign in with a Claude Console account instead.",
      409,
    );
  cancelClaudeLogin();
  const child = launch(
    "ant",
    ["auth", "login", "--no-browser", "--timeout", "10m"],
    { env: process.env, stdio: ["pipe", "pipe", "pipe"] },
  );
  const current: Session = { child, exited: false };
  session = current;
  let output = "";
  return new Promise<{ url: string }>((resolve, reject) => {
    const settle = (error?: Error) => {
      clearTimeout(timer);
      if (error) {
        if (session === current) cancelClaudeLogin();
        reject(error);
      } else resolve({ url: current.url! });
    };
    const timer = setTimeout(
      () =>
        settle(
          Object.assign(
            Error(
              "The Anthropic CLI did not print a sign-in link. Run npm run claude:login in the project folder instead.",
            ),
            { status: 502 },
          ),
        ),
      20000,
    );
    const collect = (chunk: string) => {
      if (current.url) return;
      output = (output + chunk).slice(-8000);
      const link = output.match(LINK)?.[0];
      if (link) {
        current.url = link;
        settle();
      }
    };
    child.stdout?.setEncoding("utf8").on("data", collect);
    child.stderr?.setEncoding("utf8").on("data", collect);
    child.on("error", (error: NodeJS.ErrnoException) =>
      settle(
        Object.assign(
          Error(error.code === "ENOENT" ? missingCli : error.message),
          { status: error.code === "ENOENT" ? 409 : 502 },
        ),
      ),
    );
    child.on("exit", (code) => {
      current.exited = true;
      current.code = code;
      if (!current.url)
        settle(
          Object.assign(
            Error(
              "The Anthropic CLI stopped before showing a sign-in link. Run npm run claude:login in the project folder instead.",
            ),
            { status: 502 },
          ),
        );
    });
  });
}

/** Hand the code from the Console page to the waiting CLI. */
export async function submitClaudeLoginCode(code: string) {
  const current = session;
  if (!current || current.exited)
    fail("No Claude sign-in is waiting. Start sign-in again.", 409);
  const value = code.trim();
  if (!/^[\x21-\x7e]{4,4096}$/.test(value))
    fail("Paste the code exactly as the Claude Console shows it.", 400);
  current.child.stdin?.write(value + "\n");
  const exitCode = await new Promise<number | null>((resolve) => {
    if (current.exited) return resolve(current.code ?? null);
    const timer = setTimeout(() => resolve(null), 60000);
    current.child.once("exit", (c) => {
      clearTimeout(timer);
      resolve(c);
    });
  });
  if (session === current) session = undefined;
  if (exitCode !== 0) {
    if (!current.exited) current.child.kill("SIGTERM");
    fail(
      "Claude sign-in was not completed. Start again, or run npm run claude:login in the project folder.",
      502,
    );
  }
  return { signedIn: true };
}

export async function claudeLogout(launch: Launch = spawn) {
  cancelClaudeLogin();
  await new Promise<void>((resolve, reject) => {
    const child = launch("ant", ["auth", "logout"], {
      env: process.env,
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(Object.assign(Error("Sign-out timed out"), { status: 504 }));
    }, 15000);
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        Object.assign(
          Error(error.code === "ENOENT" ? missingCli : error.message),
          { status: 409 },
        ),
      );
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else
        reject(
          Object.assign(Error("The Anthropic CLI could not sign out"), {
            status: 502,
          }),
        );
    });
  });
  return { signedOut: true };
}
