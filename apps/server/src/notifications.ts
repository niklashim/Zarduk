import type { Express } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { StudioEvent, Task } from "../../../packages/shared/src/types.js";
import { redactSecrets } from "../../../packages/shared/src/secrets.js";
import { fail, organization } from "./organization.js";
import type { Store } from "./store.js";

/**
 * Slack and Microsoft Teams notifications. The owner pastes an incoming
 * webhook address for a channel or chat; Zarduk posts a short message there
 * when work finishes, fails or waits for them. Messages carry the task's
 * title, ID, agent and outcome, never prompts, reports or file contents.
 *
 * The address is the credential: it is stored in Studio's database, never
 * returned by the API, and only the hosts Slack and Microsoft use for
 * webhooks are accepted, so a saved address cannot be pointed at something
 * else.
 */
export type NotifyKind = "slack" | "teams";
export type NotifyTopic = "done" | "failed" | "needsYou";
export type NotifyTarget = {
  id: string;
  kind: NotifyKind;
  name: string;
  url: string;
  /** Slack member ID (U…) to mention, so the message notifies that person. */
  mention?: string;
  topics: Record<NotifyTopic, boolean>;
  enabled: boolean;
  createdAt: string;
};

const hosts: Record<NotifyKind, RegExp> = {
  slack: /^hooks\.slack(-gov)?\.com$/,
  // Teams Workflows (Power Automate) and the older Office 365 connectors.
  teams:
    /(^|\.)(webhook\.office\.com|logic\.azure\.com|api\.powerplatform\.com|webhook\.office365\.us)$/,
};

export function checkWebhook(kind: NotifyKind, value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail("Paste the full webhook address, starting with https://");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !hosts[kind].test(url.hostname.toLowerCase())
  )
    fail(
      kind === "slack"
        ? "A Slack webhook address starts with https://hooks.slack.com/"
        : "A Teams webhook address is on webhook.office.com, logic.azure.com or api.powerplatform.com",
    );
  return url.toString();
}

/** The request body each service expects for a plain message. */
export function webhookBody(
  kind: NotifyKind,
  message: { title: string; lines: string[] },
  mention?: string,
) {
  if (kind === "slack") {
    // Slack reads <, > and & as markup.
    const esc = (text: string) =>
      text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return {
      text: [
        `${mention ? `<@${mention}> ` : ""}*${esc(message.title)}*`,
        ...message.lines.map(esc),
      ].join("\n"),
    };
  }
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            {
              type: "TextBlock",
              text: message.title,
              weight: "Bolder",
              wrap: true,
            },
            ...message.lines.map((text) => ({
              type: "TextBlock",
              text,
              wrap: true,
              spacing: "Small",
            })),
          ],
        },
      },
    ],
  };
}

const duration = (task: Task) => {
  if (!task.startedAt || !task.finishedAt) return "";
  const seconds = Math.round(
    (Date.parse(task.finishedAt) - Date.parse(task.startedAt)) / 1000,
  );
  return seconds >= 60
    ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${seconds}s`;
};

/** What to say about an event, or undefined when it is not worth a message. */
export function describeEvent(
  event: Pick<StudioEvent, "kind" | "message">,
  task: Task | undefined,
  room?: string,
): { topic: NotifyTopic; title: string; lines: string[] } | undefined {
  if (!task) return;
  const name = `${task.reference ? `${task.reference} · ` : ""}${task.title}`;
  const where = [room, task.assignment?.instanceName]
    .filter(Boolean)
    .join(" · ");
  const lines = (...extra: (string | undefined | false)[]) =>
    [where, ...extra].filter((line): line is string => !!line);
  switch (event.kind) {
    case "task.completed":
      if (task.epic)
        return {
          topic: "done",
          title: `Epic closed: ${name}`,
          lines: lines(),
        };
      // Preparation steps complete too; only real runs are worth a message.
      if (!task.startedAt) return;
      return {
        topic: "done",
        title: `Finished: ${name}`,
        lines: lines(
          [
            duration(task) && `Ran ${duration(task)}`,
            `${task.changes.length} file${task.changes.length === 1 ? "" : "s"} changed`,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      };
    case "task.failed":
      return {
        topic: "failed",
        title: `Failed: ${name}`,
        lines: lines(task.error ? task.error.slice(0, 300) : undefined),
      };
    case "task.awaiting_approval":
      return {
        topic: "needsYou",
        title: `Waiting for your approval: ${name}`,
        lines: lines(),
      };
    case "epic.ready":
      return {
        topic: "needsYou",
        title: `Epic ready for sign-off: ${name}`,
        lines: lines(),
      };
    case "epic.blocked":
      return {
        topic: "needsYou",
        title: `Epic needs you: ${name}`,
        lines: lines(event.message.slice(0, 300)),
      };
    case "git.commit_pending":
      return {
        topic: "needsYou",
        title: `Changes wait for your review: ${name}`,
        lines: lines(event.message.slice(0, 300)),
      };
  }
}

async function post(target: NotifyTarget, body: unknown) {
  const response = await fetch(target.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok)
    throw Error(
      `${target.kind === "slack" ? "Slack" : "Teams"} answered HTTP ${response.status}`,
    );
}

const topics = z
  .object({ done: z.boolean(), failed: z.boolean(), needsYou: z.boolean() })
  .strict();

export function notificationApi(app: Express, store: Store) {
  const all = () => store.setting<NotifyTarget[]>("notifications:targets", []);
  const save = (targets: NotifyTarget[]) =>
    store.saveSetting("notifications:targets", targets);
  // The address never leaves Studio again; show only where it points.
  const shown = ({ url, ...target }: NotifyTarget) => ({
    ...target,
    host: new URL(url).hostname,
  });
  const find = (id: string) =>
    all().find((target) => target.id === id) ||
    fail("Unknown notification", 404);

  app.get("/api/notifications", (_req, res) => res.json(all().map(shown)));
  app.post("/api/notifications", (req, res) => {
    const input = z
      .object({
        kind: z.enum(["slack", "teams"]),
        name: z.string().trim().min(1).max(60),
        url: z.string().trim().min(10).max(2000),
        mention: z
          .string()
          .trim()
          .regex(
            /^[UW][A-Z0-9]{6,20}$/,
            "A Slack member ID looks like U012AB3CD",
          )
          .optional(),
        topics: topics.default({ done: true, failed: true, needsYou: true }),
      })
      .strict()
      .parse(req.body);
    const targets = all();
    if (targets.length >= 10) fail("At most 10 notifications", 409);
    const target: NotifyTarget = {
      id: randomUUID(),
      kind: input.kind,
      name: input.name,
      url: checkWebhook(input.kind, input.url),
      ...(input.kind === "slack" && input.mention
        ? { mention: input.mention }
        : {}),
      topics: input.topics,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    save([...targets, target]);
    store.event(
      null,
      "notify.added",
      `${target.kind === "slack" ? "Slack" : "Teams"} notifications “${target.name}” added.`,
    );
    res.status(201).json(shown(target));
  });
  app.post("/api/notifications/:id", (req, res) => {
    const input = z
      .object({ enabled: z.boolean().optional(), topics: topics.optional() })
      .strict()
      .parse(req.body);
    const target = find(req.params.id);
    const next = {
      ...target,
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.topics ? { topics: input.topics } : {}),
    };
    save(all().map((item) => (item.id === next.id ? next : item)));
    res.json(shown(next));
  });
  app.post("/api/notifications/:id/remove", (req, res) => {
    const target = find(req.params.id);
    save(all().filter((item) => item.id !== target.id));
    store.event(
      null,
      "notify.removed",
      `Notifications “${target.name}” removed.`,
    );
    res.json({ removed: true });
  });
  app.post("/api/notifications/:id/test", async (req, res) => {
    const target = find(req.params.id);
    await post(
      target,
      webhookBody(
        target.kind,
        {
          title: "Zarduk is connected",
          lines: ["You'll get a message here when work finishes or needs you."],
        },
        target.mention,
      ),
    ).catch((error) => fail((error as Error).message, 502));
    res.json({ sent: true });
  });

  return {
    onEvent(event: StudioEvent) {
      if (!event.taskId || event.kind.startsWith("notify.")) return;
      const targets = all().filter((target) => target.enabled);
      if (!targets.length) return;
      const task = store.findTask(event.taskId);
      const room = task?.departmentId
        ? organization(store).departments.find(
            (d) => d.id === task.departmentId,
          )?.name
        : undefined;
      const message = describeEvent(event, task, room);
      if (!message) return;
      const safe = {
        title: redactSecrets(message.title),
        lines: message.lines.map(redactSecrets),
      };
      for (const target of targets) {
        if (!target.topics[message.topic]) continue;
        void post(target, webhookBody(target.kind, safe, target.mention)).catch(
          (error) =>
            store.event(
              null,
              "notify.failed",
              `Could not notify “${target.name}”: ${(error as Error).message}`,
            ),
        );
      }
    },
  };
}
