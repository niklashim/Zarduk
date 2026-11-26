import { useDraft } from "./drafts.js";
import { useEffect, useRef, useState } from "react";
import {
  AtSign,
  Hash,
  LoaderCircle,
  MessageSquare,
  Send,
  X,
} from "lucide-react";
import type {
  ConversationPost,
  EpicReference,
} from "../../../packages/shared/src/conversations.js";
import type { ExecutionMode } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";
import { completion, typedMentions, type Member } from "./mentions.js";
import "./conversations.css";

type Suggestion =
  { kind: "agent"; member: Member } | { kind: "epic"; epic: EpicReference };

function epicMatchRank(epic: EpicReference, query: string) {
  const reference = epic.reference.toLowerCase();
  const alias = `epic-${Number(reference.split("-").at(-1))}`;
  const title = epic.title.toLowerCase();
  const shorthand = /^epic-(\d+)$/.exec(query);
  if (
    query === reference ||
    (shorthand && alias === `epic-${Number(shorthand[1])}`)
  )
    return 0;
  if (
    reference.startsWith(query) ||
    alias.startsWith(query) ||
    title.startsWith(query)
  )
    return 1;
  return reference.includes(query) || title.includes(query) ? 2 : -1;
}

function Thread({
  executionMode,
  endpoint,
  room,
  epics,
  openTask,
  readOnly,
}: {
  endpoint: string;
  executionMode?: ExecutionMode;
  room?: {
    name: string;
    projectId: string;
    executionMode: ExecutionMode;
    members: Member[];
  };
  epics: EpicReference[];
  openTask?: (id: string) => void;
  readOnly?: boolean;
}) {
  const [posts, setPosts] = useState<ConversationPost[]>();
  const [draft, setDraft] = useDraft(`chat.${endpoint}`);
  const [selected, setSelected] = useState<Member[]>([]);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [sendError, setSendError] = useState("");
  const request = useRef<{ draft: string; id: string } | undefined>(undefined);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [reload, setReload] = useState(0);
  const [caret, setCaret] = useState(0);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let current = true;
    let pending: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const next = await studioRequest<ConversationPost[]>(endpoint);
        if (current) {
          setPosts(next);
          setLoadError("");
        }
      } catch (error) {
        if (current) setLoadError((error as Error).message);
      } finally {
        if (current) pending = setTimeout(load, 2000);
      }
    };
    void load();
    return () => {
      current = false;
      clearTimeout(pending);
    };
  }, [endpoint, reload]);

  useEffect(() => {
    if (follow.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [posts]);

  const fragment = completion(draft, caret);
  const query = fragment?.query.trim().toLowerCase() || "";
  const suggestions: Suggestion[] =
    dismissed ||
    !fragment ||
    /^#EPIC-[\w-]+-\d+\s+$/i.test(draft.slice(fragment.start, caret))
      ? []
      : fragment.kind === "agent"
        ? (room && selected.length < 8 ? room.members : [])
            .filter(
              (agent) =>
                !selected.some((member) => member.id === agent.id) &&
                agent.name.toLowerCase().includes(query),
            )
            .slice(0, 6)
            .map((member) => ({ kind: "agent", member }))
        : epics
            .map((epic) => ({ epic, rank: epicMatchRank(epic, query) }))
            .filter(({ rank }) => rank >= 0)
            .sort((left, right) => left.rank - right.rank)
            .slice(0, 6)
            .map(({ epic }) => ({ kind: "epic", epic }));
  const activeIndex = Math.min(activeSuggestion, suggestions.length - 1);

  const moveCaret = (position: number) => {
    setCaret(position);
    setActiveSuggestion(0);
    setDismissed(false);
  };

  const toggle = (member: Member) => {
    setSelected((previous) =>
      previous.some((item) => item.id === member.id)
        ? previous.filter((item) => item.id !== member.id)
        : previous.length < 8
          ? [...previous, member]
          : previous,
    );
    composer.current?.focus();
  };

  const selectSuggestion = (suggestion: Suggestion) => {
    if (!fragment) return;
    const before = draft.slice(0, fragment.start);
    const after = draft.slice(caret);
    const insert =
      suggestion.kind === "epic"
        ? `#${suggestion.epic.reference}${/^\s|^[.,?!;:)]/.test(after) ? "" : " "}`
        : "";
    const prefix =
      suggestion.kind === "agent" && (!after || /^\s/.test(after))
        ? before.trimEnd()
        : before;
    if (suggestion.kind === "agent") toggle(suggestion.member);
    setDraft(prefix + insert + after);
    const position = prefix.length + insert.length;
    moveCaret(position);
    setDismissed(true);
    requestAnimationFrame(() => {
      composer.current?.focus();
      composer.current?.setSelectionRange(position, position);
    });
  };

  const send = async () => {
    const content = draft.trim();
    if (!content || readOnly) return;
    const mentions = new Set(selected.map((member) => member.id));
    if (room) {
      for (const { member } of typedMentions(content, room.members))
        mentions.add(member.id);
      if (mentions.size > 8) {
        setSendError("Mention up to eight agents per message.");
        return;
      }
    }
    const roomMessage = room && {
      projectId: room.projectId,
      executionMode: room.executionMode,
      mentions: [...mentions],
    };
    const fingerprint = JSON.stringify({ content, roomMessage, executionMode });
    if (request.current?.draft !== fingerprint)
      request.current = { draft: fingerprint, id: crypto.randomUUID() };
    setSending(true);
    setSendError("");
    try {
      const post = await studioRequest<ConversationPost>(endpoint, {
        id: request.current.id,
        content,
        executionMode,
        ...roomMessage,
      });
      request.current = undefined;
      follow.current = true;
      setPosts((previous) =>
        previous?.some((item) => item.id === post.id)
          ? previous
          : [...(previous || []), post],
      );
      setDraft("");
      moveCaret(0);
      setSelected([]);
      setReload((version) => version + 1);
    } catch (error) {
      setSendError((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      className={room ? "panel room-chat" : "epic-conversation"}
      aria-label={room ? "Room conversation" : "Project Manager conversation"}
    >
      <header className={room ? "panel-head" : "conversation-heading"}>
        <h2>
          <MessageSquare size={18} />{" "}
          {room ? room.name : "Message the Project Manager"}
        </h2>
      </header>
      <div className="conversation-layout">
        <div className="conversation-main">
          <div
            className="conversation-log"
            role="log"
            aria-live="polite"
            aria-label="Messages"
            ref={scroll}
            onScroll={(event) => {
              const target = event.currentTarget;
              follow.current =
                target.scrollHeight - target.scrollTop - target.clientHeight <
                64;
            }}
          >
            {!posts && !loadError && (
              <p className="subtle">Loading messages…</p>
            )}
            {posts?.length === 0 && (
              <p className="conversation-empty subtle">
                {room
                  ? "Agent updates will appear here. Mention a teammate to give them a task."
                  : "Ask for a status update or a summary of recent work."}
              </p>
            )}
            {posts?.map((post) => {
              const pending =
                post.state === "queued" || post.state === "responding";
              return (
                <article
                  key={post.id}
                  className={`conversation-post${post.replyTo ? " conversation-reply" : ""}`}
                >
                  <span className="comment-avatar" aria-hidden="true">
                    {post.author.charAt(0)}
                  </span>
                  <div className="conversation-post-body">
                    <header>
                      <strong>{post.author}</strong>
                      <time dateTime={post.createdAt}>
                        {new Date(post.createdAt).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </time>
                      {post.model && (
                        <small className="subtle">{post.model}</small>
                      )}
                    </header>
                    {(!!post.mentions?.length || !!post.epics?.length) && (
                      <div className="conversation-tags">
                        {post.mentions?.map((member) => (
                          <span key={member.id}>@{member.name}</span>
                        ))}
                        {post.epics?.map((epic) => (
                          <button
                            key={epic.id}
                            type="button"
                            title={epic.title}
                            onClick={() => openTask?.(epic.id)}
                          >
                            <Hash size={12} /> {epic.reference}
                          </button>
                        ))}
                      </div>
                    )}
                    {pending ? (
                      <p className="subtle">
                        <LoaderCircle size={14} className="spin" />{" "}
                        {post.state === "queued"
                          ? post.managerProvider === "codex"
                            ? "Waiting for Codex…"
                            : "Waiting to respond…"
                          : "Responding…"}
                      </p>
                    ) : (
                      <p
                        className={
                          post.state === "failed" ? "error-text" : undefined
                        }
                      >
                        {post.content}
                      </p>
                    )}
                    {!!post.screenshots?.length && (
                      <div className="conversation-screenshots">
                        {post.screenshots.map((screenshot) => (
                          <a
                            key={screenshot.url}
                            href={screenshot.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <img
                              src={screenshot.url}
                              alt={screenshot.name}
                              loading="lazy"
                              onError={(event) => {
                                event.currentTarget.hidden = true;
                              }}
                            />
                            <small>{screenshot.name}</small>
                          </a>
                        ))}
                      </div>
                    )}
                    {post.taskId && openTask && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => openTask(post.taskId!)}
                      >
                        View task
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {loadError && (
            <p className="error-text" role="status">
              {loadError}
            </p>
          )}
          {!readOnly && (
            <form
              className="conversation-composer"
              onSubmit={(event) => {
                event.preventDefault();
                if (!sending) void send();
              }}
            >
              <label
                htmlFor={room ? "room-chat-message" : "epic-manager-message"}
              >
                {room ? "Message the room" : "Message for the Project Manager"}
              </label>
              {!!selected.length && (
                <div className="conversation-tags">
                  {selected.map((member) => (
                    <button
                      key={member.id}
                      type="button"
                      disabled={sending}
                      aria-label={`Remove mention of ${member.name}`}
                      onClick={() => toggle(member)}
                    >
                      @{member.name} <X size={12} />
                    </button>
                  ))}
                </div>
              )}
              <div className="conversation-compose-row">
                <textarea
                  ref={composer}
                  id={room ? "room-chat-message" : "epic-manager-message"}
                  rows={2}
                  maxLength={4000}
                  value={draft}
                  disabled={sending}
                  placeholder={
                    room
                      ? "Type @ for agents or # for epics. Press Tab to complete."
                      : "How is this epic progressing?"
                  }
                  onChange={(event) => {
                    setDraft(event.currentTarget.value);
                    moveCaret(event.currentTarget.selectionStart);
                  }}
                  onSelect={(event) => {
                    if (event.currentTarget.selectionStart !== caret)
                      moveCaret(event.currentTarget.selectionStart);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (
                      event.key === "Enter" &&
                      (event.ctrlKey || event.metaKey)
                    ) {
                      event.preventDefault();
                      if (!sending) void send();
                    } else if (
                      (event.key === "Enter" || event.key === "Tab") &&
                      !event.shiftKey &&
                      suggestions.length
                    ) {
                      event.preventDefault();
                      selectSuggestion(suggestions[activeIndex]);
                    } else if (
                      suggestions.length &&
                      (event.key === "ArrowDown" || event.key === "ArrowUp")
                    ) {
                      event.preventDefault();
                      const direction = event.key === "ArrowDown" ? 1 : -1;
                      setActiveSuggestion(
                        (activeIndex + direction + suggestions.length) %
                          suggestions.length,
                      );
                    } else if (suggestions.length && event.key === "Escape") {
                      event.preventDefault();
                      setDismissed(true);
                    }
                  }}
                />
                <button
                  className="button primary"
                  disabled={sending || !draft.trim()}
                >
                  <Send size={15} /> Send
                </button>
              </div>
              {!!suggestions.length && (
                <div
                  className="conversation-suggestions"
                  aria-label={
                    fragment?.kind === "agent"
                      ? "Agent mentions"
                      : "Epic mentions"
                  }
                >
                  {suggestions.map((suggestion, index) => (
                    <button
                      key={
                        suggestion.kind === "agent"
                          ? suggestion.member.id
                          : suggestion.epic.id
                      }
                      type="button"
                      className={
                        activeIndex === index
                          ? "button conversation-suggestion-active"
                          : "button"
                      }
                      onClick={() => selectSuggestion(suggestion)}
                    >
                      {suggestion.kind === "agent" ? (
                        <>
                          <AtSign size={14} /> {suggestion.member.name}
                        </>
                      ) : (
                        <>
                          <Hash size={14} />{" "}
                          <code>{suggestion.epic.reference}</code>{" "}
                          {suggestion.epic.title}
                        </>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {room && (
                <details className="chat-help">
                  <summary>How do tags work?</summary>
                  <p>
                    Type @ and press Tab to select a teammate, or choose someone
                    from Room members. Tag one specialist to give them one task.
                    To check progress, ask “What are you working on?”
                  </p>
                  <p>
                    Type # and choose an epic to reference it. Ask the Project
                    Manager for a handoff when another specialist should take
                    over.
                  </p>
                </details>
              )}
              {sendError && (
                <p className="error-text" role="alert">
                  {sendError}
                </p>
              )}
            </form>
          )}
        </div>
        {room && (
          <aside className="conversation-members" aria-label="Room members">
            <h3>Room members</h3>
            {room.members.length ? (
              room.members.map((member) => (
                <button
                  key={member.id}
                  type="button"
                  disabled={sending}
                  aria-label={`Mention ${member.name}`}
                  aria-pressed={selected.some((item) => item.id === member.id)}
                  onClick={() => toggle(member)}
                >
                  <span className="comment-avatar" aria-hidden="true">
                    {member.name.charAt(0)}
                  </span>
                  <span>{member.name}</span>
                  <AtSign size={14} aria-hidden="true" />
                </button>
              ))
            ) : (
              <p className="subtle">No enabled agents.</p>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}

export function RoomChat({
  departmentId,
  projectId,
  executionMode,
  name,
  members,
  epics,
  openTask,
}: {
  departmentId: string;
  projectId: string;
  executionMode: ExecutionMode;
  name: string;
  members: Member[];
  epics: EpicReference[];
  openTask: (id: string) => void;
}) {
  return (
    <Thread
      key={`${departmentId}/${projectId}`}
      endpoint={`/studio/rooms/${encodeURIComponent(departmentId)}/chat?projectId=${encodeURIComponent(projectId)}`}
      room={{ name, projectId, executionMode, members }}
      epics={epics}
      openTask={openTask}
    />
  );
}

export function EpicConversation({
  epic,
  executionMode,
  readOnly,
  openTask,
}: {
  executionMode: ExecutionMode;
  epic: { id: string; title: string; reference?: string };
  readOnly: boolean;
  openTask: (id: string) => void;
}) {
  return (
    <Thread
      executionMode={executionMode}
      key={epic.id}
      endpoint={`/studio/epics/${encodeURIComponent(epic.id)}/messages`}
      epics={epic.reference ? [{ ...epic, reference: epic.reference }] : []}
      readOnly={readOnly}
      openTask={openTask}
    />
  );
}
