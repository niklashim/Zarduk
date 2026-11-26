import { readFile } from "node:fs/promises";
import { config } from "./config.js";
export async function bridge<T>(
  path:
    | "/health"
    | "/codex/status"
    | "/codex/runs"
    | "/codex/runs/reset"
    | `/codex/runs/${string}`
    | "/validations"
    | `/validations/${string}/cancel`
    | "/folders"
    | `/folders/${string}`,
  body?: Record<string, unknown>,
  timeoutMs?: number,
): Promise<T> {
  let token: string;
  try {
    token = (await readFile(config.bridgeTokenFile, "utf8")).trim();
  } catch {
    throw Object.assign(
      new Error(
        "Host bridge not configured. Start npm run host:bridge on macOS.",
      ),
      { status: 503 },
    );
  }
  const response = await fetch(config.bridgeUrl + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(
      timeoutMs ?? (path === "/codex/status" ? 12000 : 5000),
    ),
  });
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(value.error || "Host bridge failed"), {
      status: response.status,
    });
  return value;
}
