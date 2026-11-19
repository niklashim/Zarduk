import { useEffect, useRef, useState } from "react";
import { AtSign, LoaderCircle, MessageSquare, Send, X } from "lucide-react";
import type { ConversationPost } from "../../../packages/shared/src/conversations.js";
import type { ExecutionMode } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";
import "./conversations.css";

type Member = { id: string; name: string };

function Thread({
  endpoint,
  room,
  openTask,
  readOnly,
}: {
  endpoint: string;
  room?: {
    name: string;
    projectId: string;
    executionMode: ExecutionMode;
    members: Member[];
  };
  openTask?: (id: string) => void;
  readOnly?: boolean;
}) {
  const [posts, setPosts] = useState<ConversationPost[]>();
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState<Member[]>([]);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [sendError, setSendError] = useState("");
  const request = useRef<{ draft: string; id: string } | undefined>(undefined);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [reload, setReload] = useState(0);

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

  const mention = room && /(?:^|\s)@([^@\n]{0,40})$/.exec(draft);
  const suggestions = mention
    ? room.members
        .filter(
          (agent) =>
            !selected.some((member) => member.id === agent.id) &&
            agent.name.toLowerCase().includes(mention[1].toLowerCase()),
        )
        .slice(0, 6)
    : [];

  const toggle = (member: Member) => {
    setSelected((previous) =>
      previous.some((item) => item.id === member.id)
        ? previous.filter((item) => item.id !== member.id)
        : previous.length < 8
          ? [...previous, member]
          : previous,
    );
    if (mention) setDraft(draft.slice(0, mention.index).trimEnd());
    composer.current?.focus();
  };

  const send = async () => {
    const content = draft.trim();
    if (!content || readOnly) return;
    const mentions = new Set(selected.map((member) => member.id));
    if (room) {
      for (const match of content.matchAll(/(?:^|\s)@([\w-]+)/g)) {
        const token = match[1].toLowerCase();
        const rest = content
          .slice(match.index + match[0].indexOf("@") + 1)
          .toLowerCase();
        const exact = room.members.find(
          (member) => member.id.toLowerCase() === token,
        );
        const byName = room.members.filter((member) => {
          const name = member.name.toLowerCase();
          return (
            rest.startsWith(name) && !/[\w-]/.test(rest[name.length] || "")
          );
        });
        const byFirstName = room.members.filter(
          (member) => member.name.toLowerCase().split(/\s+/)[0] === token,
        );
        const member =
          exact ||
          (byName.length === 1 ? byName[0] : undefined) ||
          (byFirstName.length === 1 ? byFirstName[0] : undefined);
        if (member) mentions.add(member.id);
      }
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
    const fingerprint = JSON.stringify({ content, roomMessage });
    if (request.current?.draft !== fingerprint)
      request.current = { draft: fingerprint, id: crypto.randomUUID() };
    setSending(true);
    setSendError("");
    try {
      const post = await studioRequest<ConversationPost>(endpoint, {
        id: request.current.id,
        content,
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
                    {!!post.mentions?.length && (
                      <div className="conversation-tags">
                        {post.mentions.map((member) => (
                          <span key={member.id}>@{member.name}</span>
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
                      ? "Write a message or type @ to tag an agent"
                      : "How is this epic progressing?"
                  }
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      (event.ctrlKey || event.metaKey)
                    ) {
                      event.preventDefault();
                      if (!sending) void send();
                    } else if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      suggestions.length
                    ) {
                      event.preventDefault();
                      toggle(suggestions[0]);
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
                  aria-label="Agent mentions"
                >
                  {suggestions.map((member) => (
                    <button
                      key={member.id}
                      type="button"
                      className="button"
                      onClick={() => toggle(member)}
                    >
                      <AtSign size={14} /> {member.name}
                    </button>
                  ))}
                </div>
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
  openTask,
}: {
  departmentId: string;
  projectId: string;
  executionMode: ExecutionMode;
  name: string;
  members: Member[];
  openTask: (id: string) => void;
}) {
  return (
    <Thread
      key={`${departmentId}/${projectId}`}
      endpoint={`/studio/rooms/${encodeURIComponent(departmentId)}/chat?projectId=${encodeURIComponent(projectId)}`}
      room={{ name, projectId, executionMode, members }}
      openTask={openTask}
    />
  );
}

export function EpicConversation({
  id,
  readOnly,
  openTask,
}: {
  id: string;
  readOnly: boolean;
  openTask: (id: string) => void;
}) {
  return (
    <Thread
      key={id}
      endpoint={`/studio/epics/${encodeURIComponent(id)}/messages`}
      readOnly={readOnly}
      openTask={openTask}
    />
  );
}
