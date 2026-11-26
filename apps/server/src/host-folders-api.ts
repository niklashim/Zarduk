import type { Express } from "express";
import { z } from "zod";
import { bridge } from "./bridge.js";
import { config } from "./config.js";
import { gateway } from "./opencode-v2.js";
import { fail } from "./organization.js";
import type { Store } from "./store.js";
import type { Project } from "../../../packages/shared/src/types.js";

// Folders on this Mac: the native host bridge validates and bind-mounts each
// chosen folder on its own; Studio lists them and registers mounted ones as
// projects through the worker's catalog.

export type SharedFolderView = {
  id: string;
  name: string;
  hostPath: string;
  containerPath: string;
  mounted: boolean;
  projectId?: string;
};
export type FolderJob = {
  id: string;
  action: "share" | "unshare";
  folderId: string;
  state: "running" | "done" | "failed";
  log: string[];
  error?: string;
};

export const BRIDGE_OFFLINE =
  "The host bridge isn't running, so Studio can't see folders on your Mac. Start it in a Terminal from the Zarduk folder with: npm run host:bridge";

async function viaBridge<T>(
  path: Parameters<typeof bridge>[0],
  body?: Record<string, unknown>,
  timeoutMs?: number,
): Promise<T> {
  try {
    return await bridge<T>(path, body, timeoutMs);
  } catch (error: any) {
    if (error?.status === 404 && /Unknown operation/.test(error.message))
      throw Object.assign(
        new Error(
          "The running host bridge is from an older version. Stop it with Ctrl+C and start it again with npm run host:bridge.",
        ),
        { status: 503, code: "bridge_outdated" },
      );
    if (typeof error?.status === "number" && error.status !== 503) throw error;
    if (error?.status === 503 && !/not configured/i.test(error.message))
      throw error;
    throw Object.assign(new Error(BRIDGE_OFFLINE), {
      status: 503,
      code: "bridge_offline",
    });
  }
}

export function hostFolderRoutes(
  app: Express,
  store: Store,
  // Same rule as archiving a project: no rooms or pending work may use it.
  assertProjectUnused: (projectId: string) => void,
) {
  const requireBackend = () => {
    if (config.executionBackend !== "opencode-v2")
      fail("Folders on this Mac require the OpenCode Docker backend", 409);
  };
  // Adding or removing a folder recreates the containers, which would cut
  // running work short.
  const requireIdle = () => {
    if (
      store
        .tasks()
        .some((t) =>
          ["connecting", "queued", "running", "validating"].includes(t.state),
        )
    )
      fail(
        "Adding or removing a folder restarts the containers. Wait for running tasks to finish or cancel them first.",
        409,
      );
  };
  app.get("/api/host-folders", async (_req, res) => {
    requireBackend();
    const folders = await gateway<SharedFolderView[]>("/projects/shared");
    let status: {
      online: boolean;
      available: boolean;
      message?: string;
      platform?: string;
      job?: FolderJob | null;
    };
    try {
      const value = await viaBridge<{
        available: boolean;
        error?: string;
        platform: string;
        job: FolderJob | null;
      }>("/folders");
      status = {
        online: true,
        available: value.available,
        platform: value.platform,
        job: value.job,
        ...(value.error ? { message: value.error } : {}),
      };
    } catch (error: any) {
      status = { online: false, available: false, message: error.message };
    }
    const { job, ...bridgeStatus } = status;
    res.json({ bridge: bridgeStatus, folders, job: job ?? null });
  });
  app.post("/api/host-folders/browse", async (req, res) => {
    requireBackend();
    const input = z
      .object({ path: z.string().max(4096).optional() })
      .strict()
      .parse(req.body);
    res.json(await viaBridge("/folders/browse", input));
  });
  app.post("/api/host-folders/choose", async (_req, res) => {
    requireBackend();
    // Waits for the owner to pick a folder in the macOS dialog.
    res.json(await viaBridge("/folders/choose", {}, 310000));
  });
  app.post("/api/host-folders/share", async (req, res) => {
    requireBackend();
    const input = z
      .object({ path: z.string().min(1).max(4096) })
      .strict()
      .parse(req.body);
    requireIdle();
    const result = await viaBridge<{ folder: SharedFolderView }>(
      "/folders/share",
      input,
      15000,
    );
    store.event(
      null,
      "project.folder_shared",
      `Shared a folder from this Mac: ${result.folder.name}. Containers restart to mount it.`,
    );
    res.json(result);
  });
  app.post("/api/host-folders/unshare", async (req, res) => {
    requireBackend();
    const { id } = z
      .object({ id: z.string().regex(/^[a-z0-9-]{1,40}-[0-9a-f]{10}$/) })
      .strict()
      .parse(req.body);
    requireIdle();
    const folders = await gateway<SharedFolderView[]>("/projects/shared");
    const folder = folders.find((f) => f.id === id);
    if (folder?.projectId) {
      assertProjectUnused(folder.projectId);
      // Confirm the bridge is reachable before removing the project.
      await viaBridge("/folders");
      await gateway("/projects/archive", { id: folder.projectId });
      config.projects = await gateway<Project[]>("/projects");
    }
    const result = await viaBridge<{ folder: SharedFolderView }>(
      "/folders/unshare",
      { id },
      15000,
    );
    store.event(
      null,
      "project.folder_unshared",
      `Stopped sharing ${result.folder.name}; its files stay on this Mac. Containers restart to unmount it.`,
    );
    res.json(result);
  });
}
