import { configureTestTeam } from "./fixtures/configured-team.js";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { config } from "../apps/server/src/config.js";
import { createApp } from "../apps/server/src/app.js";
import { Store } from "../apps/server/src/store.js";
import { TaskManager } from "../apps/server/src/tasks.js";
import { assignment, organization } from "../apps/server/src/organization.js";
import type { ConversationPost } from "../packages/shared/src/conversations.js";
import type { Task } from "../packages/shared/src/types.js";

it("keeps epic answers and room messages scoped, dispatches mentions, and hands UX changes to QA with screenshot evidence", async () => {
  const previous = { ...config };
  const dir = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "zarduk-conversations-")),
  );
  const workspace = path.join(dir, "workspace");
  await mkdir(workspace);
  const store = new Store(path.join(dir, "studio.sqlite"));
  Object.assign(config, {
    executionBackend: "opencode-v2",
    legacyGodot: false,
    projects: [{ id: "workspace", name: "Fixture", path: workspace }],
    bridgeTokenFile: path.join(dir, "token"),
    workerUrl: "http://127.0.0.1:4391",
    ollamaUrl: "http://127.0.0.1:4392",
    ollamaModel: "fixture",
    opencodeModel: "fixture",
  });
  await writeFile(config.bridgeTokenFile, "fixture-token");
  const nativeFetch = globalThis.fetch;
  const managerContexts: string[] = [];
  const localContexts: string[] = [];
  let pendingLocalReply: Promise<void> | undefined;
  const managerModels: (string | undefined)[] = [];
  const executed: string[] = [];
  const hostedReview = "Hosted evidence collection";
  let finishHostedRun: (() => void) | undefined;
  vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
    if (url.startsWith(config.ollamaUrl)) {
      if (url.endsWith("/api/tags") || url.endsWith("/api/ps"))
        return Response.json({ models: [{ name: "fixture" }] });
      if (url.endsWith("/api/show"))
        return Response.json({ capabilities: ["tools"] });
      const { format, messages } = JSON.parse(String(options?.body));
      if (format && !format.properties?.assignment) {
        return Response.json({
          done: true,
          message: {
            content: JSON.stringify({
              summary: "Ready for review",
              steps: ["Inspect affected files"],
              validation: ["Check the result"],
            }),
          },
        });
      }
      localContexts.push(messages[1].content);
      await pendingLocalReply;
      return Response.json({
        done: true,
        message: {
          content: JSON.stringify({
            reply: "Ollama replied about the epic.",
            assignment: null,
          }),
        },
      });
    }
    if (url === config.workerUrl + "/connections")
      return Response.json({
        connected: true,
        models: [
          {
            providerID: "openai",
            id: "gpt-6.2-sol",
            enabled: true,
            tools: true,
          },
        ],
      });
    if (url === config.workerUrl + "/manager") {
      const { messages, approvedManagerModel } = JSON.parse(
        String(options?.body),
      );
      managerContexts.push(messages[1].content);
      managerModels.push(approvedManagerModel);
      const context = JSON.parse(messages[1].content);
      const delegate =
        context.question === "Great, task him with that and have him start.";
      const invalidDelegate =
        context.question === "Assign that task outside the room.";
      const designQuestion = context.question.includes("hero eyebrow");
      if (designQuestion) {
        expect(messages[0].content).toContain("You are UX Designer");
        expect(context.tasks).toContainEqual(
          expect.objectContaining({ title: "Improve the main screen" }),
        );
      }
      return Response.json({
        model: approvedManagerModel || "opencode/free-fixture",
        text: JSON.stringify({
          reply: designQuestion
            ? "A hero eyebrow is the short label above the main headline."
            : approvedManagerModel
              ? "The specialist is still working."
              : messages[1].content.includes(hostedReview)
                ? "The hosted evidence collector is still working."
                : "The implementation run finished. QA is still pending.",
          assignment:
            delegate || invalidDelegate
              ? {
                  title: "Verify the main screen layout",
                  agentId: invalidDelegate
                    ? "infra_manager"
                    : "studio_reviewer",
                  prompt:
                    "Review keyboard focus and the main screen layout. Report discrepancies.",
                  epic: delegate
                    ? { id: context.availableEpics[0].id, stage: 1 }
                    : null,
                }
              : null,
        }),
      });
    }
    if (url === config.workerUrl + "/runs") {
      const { prompt } = JSON.parse(String(options?.body));
      executed.push(prompt);
      if (prompt === hostedReview) {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(controller) {
              const emit = (row: unknown) =>
                controller.enqueue(encoder.encode(JSON.stringify(row) + "\n"));
              emit({ type: "started", sessionID: "hosted-fixture" });
              finishHostedRun = () => {
                finishHostedRun = undefined;
                emit({
                  type: "output",
                  stream: "stdout",
                  text: '{"type":"step_finish","part":{"reason":"stop"}}\n',
                });
                emit({ type: "exit", code: 0 });
                controller.close();
              };
            },
          }),
        );
      }
      const event = (body: unknown) => ({
        type: "output",
        stream: "stdout",
        text: JSON.stringify(body) + "\n",
      });
      return new Response(
        [
          { type: "started", sessionID: "chat-fixture" },
          event({
            type: "text",
            part: {
              type: "text",
              text: "QA checked the result and recorded evidence.",
            },
          }),
          event({ type: "step_finish", part: { reason: "stop" } }),
          { type: "exit", code: 0 },
        ]
          .map((row) => JSON.stringify(row))
          .join("\n") + "\n",
      );
    }
    if (url === config.workerUrl + "/reset")
      return Response.json({ stopped: true });
    if (url === config.workerUrl + "/health")
      return Response.json({ status: "online" });
    return nativeFetch(url, options);
  });

  const manager = new TaskManager(store);
  configureTestTeam(store);
  const { app, close } = createApp(store, manager);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const room = "/api/studio/rooms/studio/chat";
  const otherRoom = "/api/studio/rooms/infra/chat";
  const post = (endpoint: string, body: unknown) =>
    fetch(base + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const feed = async (endpoint: string): Promise<ConversationPost[]> => {
    const response = await fetch(base + endpoint);
    expect(response.status).toBe(200);
    return response.json();
  };
  const makeTask = (title: string, departmentId = "studio") =>
    store.create(
      {
        projectId: "workspace",
        departmentId,
        title,
        prompt: title,
        provider: "local",
        executionMode: "auto",
      },
      "fixture",
      "draft",
    );
  const complete = (task: Task) => {
    store.transition(task.id, "queued");
    store.transition(task.id, "running");
    return store.transition(task.id, "completed");
  };

  try {
    const epic = makeTask("Refresh the main screen");
    store.patch(epic.id, {
      epic: {
        requestId: randomUUID(),
        phase: "awaiting_owner",
        outline: ["Implement", "Verify"],
        managerCodex: false,
      },
    });
    const child = makeTask("Epic-only implementation report");
    const reportText =
      "Updated spacing. " +
      "Details. ".repeat(300) +
      "Keyboard focus verified.";
    store.patch(child.id, {
      epicId: epic.id,
      result: reportText,
    });
    complete(child);
    const other = makeTask("Unrelated operations work", "infra");
    const messages = `/api/studio/epics/${epic.id}/messages`;
    const question = { id: randomUUID(), content: "What is the status?" };
    expect((await post(messages, question)).status).toBe(202);
    expect((await post(messages, question)).status).toBe(202);
    await vi.waitFor(async () => {
      const thread = await feed(messages);
      expect(thread).toHaveLength(2);
      expect(thread[1]).toMatchObject({
        state: "posted",
        author: "Project Manager",
        content: "The implementation run finished. QA is still pending.",
        model: "opencode/free-fixture",
      });
    });
    expect(managerContexts).toHaveLength(1);
    expect(managerContexts[0]).toContain(child.title);
    const reportExcerpt = JSON.parse(managerContexts[0]).tasks[0].report;
    expect(reportExcerpt).toHaveLength(1800);
    expect(reportExcerpt).toMatch(/^Updated spacing/);
    expect(reportExcerpt).toMatch(/Keyboard focus verified\.$/);
    expect(store.task(child.id).result).toBe(reportText);
    expect(managerContexts[0]).not.toContain(other.title);
    expect(store.task(epic.id).epic?.phase).toBe("awaiting_owner");
    expect(await feed(room)).toEqual([]);

    const invalid = await post(room, {
      projectId: "workspace",
      id: randomUUID(),
      content: "Check the layout",
      mentions: ["infra_manager"],
    });
    expect(invalid.status).toBe(403);
    const mention = {
      projectId: "workspace",
      id: randomUUID(),
      content: "Check keyboard focus",
      executionMode: "local",
      mentions: ["studio_reviewer"],
    };
    expect((await post(room, mention)).status).toBe(202);
    expect((await post(room, mention)).status).toBe(202);
    await vi.waitFor(async () => {
      const posts = await feed(room);
      expect(
        posts.some(
          (item) =>
            item.author === "Reviewer" &&
            item.content.includes("QA checked the result"),
        ),
      ).toBe(true);
    });
    expect(executed).toEqual(["Check keyboard focus"]);
    expect(await feed(otherRoom)).toEqual([]);

    const reference = store.task(epic.id).reference!;
    expect(reference).toBe("EPIC-workspace-001");
    for (const [content, mentions] of [
      ["How is epic-1 going?", []],
      [`How is #${reference} going?`, ["studio_manager"]],
    ] as const) {
      const id = randomUUID();
      const linked = await post(room, {
        id,
        content,
        mentions,
        projectId: "workspace",
      });
      expect(linked.status).toBe(202);
      expect(await linked.json()).toMatchObject({
        epics: [{ id: epic.id, reference, title: epic.title }],
      });
      await vi.waitFor(async () =>
        expect(
          (await feed(room)).find((item) => item.replyTo === id),
        ).toMatchObject({
          state: "posted",
          author: "Project Manager",
        }),
      );
      const context = JSON.parse(managerContexts.at(-1)!);
      expect(context.referencedEpics).toMatchObject([
        { id: epic.id, reference, status: "awaiting_owner" },
      ]);
      expect(context.tasks.map((item: Task) => item.title)).toEqual([
        child.title,
      ]);
    }
    expect(
      (
        await post(otherRoom, {
          id: randomUUID(),
          content: `How is ${reference} going?`,
          projectId: "workspace",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(room, {
          id: randomUUID(),
          content: "How is epic-99 going?",
          projectId: "workspace",
        })
      ).status,
    ).toBe(404);

    const cloud = {
      projectId: "workspace",
      id: randomUUID(),
      content: "Review the mobile layout",
      executionMode: "codex",
      mentions: ["studio_engineer"],
    };
    expect((await post(room, cloud)).status).toBe(202);
    await vi.waitFor(
      () => {
        expect(
          store.tasks().find((task) => task.title === cloud.content),
        ).toMatchObject({
          agentInstanceId: "studio_engineer",
          intake: { workflow: "single", phase: "awaiting_review" },
          state: "awaiting_approval",
          approvalType: "cloud",
        });
      },
      { timeout: 4000 },
    );
    expect(executed).toHaveLength(1);

    const engineer = organization(store).instances.find(
      (agent) => agent.id === "studio_engineer",
    )!;
    store.saveRecord("instance", {
      ...engineer,
      id: "studio_ux",
      name: "UX Designer",
    });
    const single = makeTask("Move the toolbar");
    store.patch(single.id, {
      assignment: await assignment(store, "studio_ux"),
      intake: {
        requestId: randomUUID(),
        originalPrompt: single.prompt,
        fingerprint: "fixture",
        phase: "awaiting_review",
        workflow: "single",
      },
      changes: [{ kind: "modified", path: "toolbar.tsx" }],
      result: "Moved and checked the toolbar.",
    });
    complete(single);
    const ux = makeTask("Improve the main screen");
    const folder = path.join(workspace, "artifacts/room-chat", ux.id);
    await mkdir(folder, { recursive: true });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XKkQAAAAASUVORK5CYII=",
      "base64",
    );
    await writeFile(path.join(folder, "after.png"), png);
    await writeFile(path.join(folder, "invalid.png"), "not an image");
    await symlink(
      path.join(folder, "after.png"),
      path.join(folder, "symlink.png"),
    );
    store.patch(ux.id, {
      assignment: await assignment(store, "studio_ux"),
      changes: [{ kind: "modified", path: "screen.tsx" }],
      result: "The screen now has a better focus outline.",
    });
    complete(ux);
    await vi.waitFor(
      async () => {
        const posts = await feed(room);
        expect(
          posts.find((item) => item.replyTo === `report:${ux.id}`),
        ).toMatchObject({
          author: "Project Manager",
          mentions: [{ id: "studio_reviewer", name: "Reviewer" }],
        });
        expect(
          posts.some((item) =>
            item.content.includes("Finished “Verify Improve the main screen”"),
          ),
        ).toBe(true);
      },
      { timeout: 4000 },
    );
    expect(store.conversationPost(`qa:${single.id}`)).toBeUndefined();
    expect(executed).toHaveLength(2);
    expect(executed[1]).toContain("screen.tsx");
    const report = (await feed(room)).find(
      (item) => item.id === `report:${ux.id}`,
    )!;
    expect(report.content).toContain("better focus outline");
    const image = await fetch(base + report.screenshots![0].url);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
    for (const name of ["invalid.png", "symlink.png", "..%2Fafter.png"])
      expect(
        (await fetch(`${base}${room}/screenshots/${ux.id}/${name}`)).status,
      ).toBe(404);
    expect(
      (await fetch(`${base}${otherRoom}/screenshots/${ux.id}/after.png`))
        .status,
    ).toBe(404);
    expect(
      (await feed(room)).filter((item) => item.id === `qa:${ux.id}`),
    ).toHaveLength(1);

    const clarification = {
      projectId: "workspace",
      id: randomUUID(),
      mentions: ["studio_ux"],
      content: '@UX Designer what do you mean with "hero eyebrow"',
    };
    const taskCount = store.tasks().length;
    expect((await post(room, clarification)).status).toBe(202);
    await vi.waitFor(async () => {
      const reply = (await feed(room)).find(
        (item) => item.replyTo === clarification.id,
      );
      expect(reply).toMatchObject({
        author: "UX Designer",
        state: "posted",
        content: "A hero eyebrow is the short label above the main headline.",
      });
      expect(reply?.taskId).toBeUndefined();
    });
    expect(store.tasks()).toHaveLength(taskCount);

    store.saveSetting("codex:enabled", true);
    store.saveSetting("scheduler:policy", { cloudTaskLimit: 1 });
    const running = store.create(
      {
        projectId: "workspace",
        departmentId: "studio",
        title: hostedReview,
        prompt: hostedReview,
        provider: "cloud",
        executionTool: "opencode",
        agentInstanceId: "studio_reviewer",
      },
      "openai/fixture",
      "draft",
    );
    store.patch(running.id, {
      assignment: await assignment(store, "studio_reviewer"),
      approvalDecision: "approved_execution",
      approvedAt: new Date().toISOString(),
      epicId: epic.id,
    });
    store.transition(running.id, "queued");
    manager.pump();
    await vi.waitFor(() =>
      expect(store.task(running.id).state).toBe("running"),
    );
    const runningCount = store.tasks().length;
    const checkIn = {
      projectId: "workspace",
      id: randomUUID(),
      mentions: ["studio_reviewer"],
      content: "@Reviewer, are you stuck again?",
    };
    expect((await post(room, checkIn)).status).toBe(202);
    expect(
      (await feed(room)).find((item) => item.replyTo === checkIn.id),
    ).toMatchObject({
      author: "Reviewer",
      state: "posted",
      content: "I’m working on “Hosted evidence collection”.",
      taskId: running.id,
    });
    expect(store.tasks()).toHaveLength(runningCount);

    const roomQuestion = {
      projectId: "workspace",
      id: randomUUID(),
      mentions: ["studio_manager"],
      content: "How is the evidence collection going?",
    };
    const epicQuestion = {
      id: randomUUID(),
      content: "What is still running?",
    };
    expect((await post(room, roomQuestion)).status).toBe(202);
    expect((await post(messages, epicQuestion)).status).toBe(202);
    await vi.waitFor(
      async () => {
        for (const [endpoint, id] of [
          [room, roomQuestion.id],
          [messages, epicQuestion.id],
        ]) {
          expect(
            (await feed(endpoint)).find((item) => item.replyTo === id),
          ).toMatchObject({
            state: "posted",
            content: "The hosted evidence collector is still working.",
          });
        }
      },
      { timeout: 4000 },
    );
    expect(store.task(running.id).state).toBe("running");
    const projectManager = organization(store).instances.find(
      (agent) => agent.id === "studio_manager",
    )!;
    store.saveRecord("instance", { ...projectManager, managerCodex: true });
    const codexQuestion = {
      ...roomQuestion,
      id: randomUUID(),
      content: "Give me the QA findings.",
    };
    expect(managerModels.every((model) => model === undefined)).toBe(true);
    expect((await post(room, codexQuestion)).status).toBe(202);
    await vi.waitFor(async () => {
      expect(
        (await feed(room)).find((item) => item.replyTo === codexQuestion.id),
      ).toMatchObject({
        state: "posted",
        managerProvider: "codex",
        model: "openai/gpt-6.2-sol",
        content: "The specialist is still working.",
      });
    });
    expect(store.task(running.id).state).toBe("running");
    finishHostedRun?.();
    await vi.waitFor(() =>
      expect(store.task(running.id).state).toBe("completed"),
    );
    const otherRoomAssignment = {
      ...roomQuestion,
      id: randomUUID(),
      content: "Assign that task outside the room.",
    };
    expect((await post(room, otherRoomAssignment)).status).toBe(202);
    await vi.waitFor(async () => {
      expect(
        (await feed(room)).find(
          (item) => item.replyTo === otherRoomAssignment.id,
        ),
      ).toMatchObject({ state: "failed" });
    });
    const beforeAssignment = store.tasks().length;
    store.patch(epic.id, {
      epic: {
        ...store.task(epic.id).epic!,
        phase: "blocked",
        activeTaskId: running.id,
      },
    });
    const handoff = {
      ...roomQuestion,
      id: randomUUID(),
      content: "Great, task him with that and have him start.",
    };
    expect((await post(room, handoff)).status).toBe(202);
    expect((await post(room, handoff)).status).toBe(202);
    await vi.waitFor(
      async () => {
        const reply = (await feed(room)).find(
          (item) => item.replyTo === handoff.id,
        );
        expect(reply).toMatchObject({
          state: "posted",
          content: expect.stringContaining(
            "I’ve assigned “Verify the main screen layout” to Reviewer",
          ),
          model: "openai/gpt-6.2-sol",
          taskId: expect.any(String),
        });
        expect(store.task(reply!.taskId!)).toMatchObject({
          epicId: epic.id,
          epicStage: 1,
          agentInstanceId: "studio_reviewer",
          state: "awaiting_approval",
          approvalType: "review",
        });
        expect(store.task(epic.id).epic).toMatchObject({
          phase: "working",
          activeTaskId: reply!.taskId,
        });
      },
      { timeout: 4000 },
    );
    expect(store.tasks()).toHaveLength(beforeAssignment + 1);
    expect(executed).toHaveLength(3);

    const oldTicket = store
      .tasks()
      .find((task) => task.title === cloud.content)!;
    expect(
      (await post(`/api/tasks/${oldTicket.id}/reject`, { reject: true }))
        .status,
    ).toBe(200);
    const oldEpic = store.create(
      {
        projectId: "workspace",
        departmentId: "studio",
        title: "Retired color palette",
        prompt: "Explore an alternate palette",
        provider: "local",
        epic: {
          requestId: randomUUID(),
          phase: "closed",
          outline: ["Compare palettes"],
          managerCodex: false,
        },
      },
      "fixture",
      "completed",
    );
    const oldChild = makeTask("Compare the retired palette");
    store.patch(oldChild.id, {
      epicId: oldEpic.id,
      result: "Use purple swatches",
    });
    complete(oldChild);
    const oldQuestion = {
      projectId: "workspace",
      id: randomUUID(),
      content: `Please recap #${oldEpic.reference}.`,
    };
    expect((await post(room, oldQuestion)).status).toBe(202);
    const oldStatus: ConversationPost = {
      id: randomUUID(),
      departmentId: "studio",
      projectId: "workspace",
      author: "Project Manager",
      agentId: "studio_manager",
      replyTo: roomQuestion.id,
      content: `You already asked me to ${oldTicket.title.toLowerCase()}.`,
      state: "posted",
      createdAt: new Date().toISOString(),
    };
    store.saveConversationPost(oldStatus);
    store.saveRecord("instance", {
      ...projectManager,
      managerCodex: false,
      preferredModel: "fixture",
    });

    const localQuestion = {
      ...roomQuestion,
      id: randomUUID(),
      content: "What work is in this room?",
      executionMode: "local",
    };
    let finishLocalReply!: () => void;
    pendingLocalReply = new Promise<void>((resolve) => {
      finishLocalReply = resolve;
    });
    try {
      expect((await post(room, localQuestion)).status).toBe(202);
      await vi.waitFor(() => expect(localContexts).toHaveLength(1));
      expect(localContexts[0]).toContain(oldTicket.title);
      expect(localContexts[0]).toContain(oldChild.title);
      expect(localContexts[0]).toContain(oldStatus.content);
      const deletion = await post("/api/tasks/history/clear", {
        taskIds: [oldTicket.id, oldEpic.id],
      });
      expect(await deletion.json()).toEqual({
        cleared: expect.arrayContaining([oldTicket.id, oldEpic.id]),
      });
    } finally {
      pendingLocalReply = undefined;
      finishLocalReply();
    }
    await vi.waitFor(
      async () => {
        expect(
          (await feed(room)).find((item) => item.replyTo === localQuestion.id),
        ).toMatchObject({ state: "posted", model: "ollama/fixture" });
      },
      { timeout: 4000 },
    );
    expect(localContexts).toHaveLength(2);
    const refreshed = localContexts[1];
    for (const item of [oldTicket, oldEpic, oldChild]) {
      expect(refreshed).not.toContain(item.title);
      expect(refreshed).not.toContain(item.reference);
    }
    expect(refreshed).not.toContain(oldStatus.content);
    expect(refreshed).toContain(epic.title);
    expect(
      (await feed(room)).some(
        ({ id }) => id === cloud.id || id === oldQuestion.id,
      ),
    ).toBe(false);
    expect(
      (await post(room, { ...oldQuestion, id: randomUUID() })).status,
    ).toBe(404);
    expect(
      (
        await post(`/api/studio/epics/${oldEpic.id}/messages`, {
          id: randomUUID(),
          content: "What were the findings?",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post("/api/tasks/history/restore", {
          taskIds: [oldTicket.id, oldEpic.id],
        })
      ).status,
    ).toBe(200);
    expect((await feed(room)).map(({ id }) => id)).toEqual(
      expect.arrayContaining([cloud.id, oldQuestion.id]),
    );
  } finally {
    finishHostedRun?.();
    close();
    await manager.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    vi.unstubAllGlobals();
    Object.assign(config, previous);
    await rm(dir, { recursive: true, force: true });
  }
}, 15000);
