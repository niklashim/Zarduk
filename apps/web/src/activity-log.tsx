import { useEffect, useMemo, useState } from "react";
import type { StudioEvent, Task } from "../../../packages/shared/src/types.js";
import { studioRequest } from "./director.js";
import "./activity-log.css";

/** What a log line says, in words (agent output is stored as JSON). */
export function eventSummary(event: StudioEvent) {
  if (event.kind.startsWith("opencode.")) {
    try {
      const value = JSON.parse(event.message);
      if (value.type === "text") return value.part?.text || "Agent response";
      if (value.type === "tool_use")
        return `${value.part?.tool || "Tool"}: ${value.part?.state?.status || "event"}`;
      return `OpenCode · ${value.type.replaceAll("_", " ")}`;
    } catch {
      return event.message;
    }
  }
  return event.message;
}

const categories = {
  all: { name: "All types", match: () => true },
  task: {
    name: "Task progress",
    match: (kind: string) => /^(task|request|scheduler|queue)\./.test(kind),
  },
  output: {
    name: "Agent output",
    match: (kind: string) =>
      /^(opencode|codex|analysis)\.|^(stdout|stderr)$/.test(kind),
  },
  manager: {
    name: "Project Manager",
    match: (kind: string) => /^(chat|manager|routing|epic)\./.test(kind),
  },
  files: {
    name: "Files and commits",
    match: (kind: string) => /^(files|git|project)\./.test(kind),
  },
  providers: {
    name: "Models and providers",
    match: (kind: string) =>
      /^(provider|model|ollama|codex\.configuration|automation|notify)/.test(
        kind,
      ),
  },
} satisfies Record<string, { name: string; match: (kind: string) => boolean }>;
type Category = keyof typeof categories;

export const isProblem = (event: StudioEvent) =>
  /fail|error|stderr|blocked|unconfirmed|interrupted/.test(event.kind);
const SYSTEM = "__system";
const ranges = { all: 0, hour: 3600e3, day: 86400e3, week: 7 * 86400e3 };

/** The events left after the owner's filters, newest first. */
export function filterEvents(
  events: StudioEvent[],
  agentOf: (event: StudioEvent) => string | undefined,
  filters: {
    category: Category;
    agent: string;
    taskId: string;
    problems: boolean;
    hideOutput: boolean;
    since: number;
    query: string;
  },
) {
  const needle = filters.query.trim().toLowerCase();
  return events
    .filter((event) => {
      if (!categories[filters.category].match(event.kind)) return false;
      if (
        filters.hideOutput &&
        filters.category !== "output" &&
        categories.output.match(event.kind) &&
        !isProblem(event)
      )
        return false;
      if (filters.problems && !isProblem(event)) return false;
      if (filters.taskId && event.taskId !== filters.taskId) return false;
      if (filters.agent) {
        const agent = agentOf(event);
        if (filters.agent === SYSTEM ? !!agent : agent !== filters.agent)
          return false;
      }
      if (filters.since && Date.parse(event.createdAt) < filters.since)
        return false;
      return (
        !needle ||
        `${event.kind} ${eventSummary(event)} ${agentOf(event) || ""}`
          .toLowerCase()
          .includes(needle)
      );
    })
    .sort((a, b) => b.id - a.id);
}

const clock = (value: string) => {
  const date = new Date(value);
  const time = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
};

/**
 * The activity log: every event in this room, filtered by agent, task, type,
 * time and text. The live view holds the newest events; older ones are
 * fetched on request.
 */
export function ActivityLog({
  events,
  tasks,
  inScope,
  onOpenTask,
}: {
  /** Live events already limited to this room and workspace. */
  events: StudioEvent[];
  tasks: Task[];
  /** The same room and workspace rule, for older events fetched here. */
  inScope: (event: StudioEvent) => boolean;
  onOpenTask: (id: string) => void;
}) {
  const [category, setCategory] = useState<Category>("all");
  const [agent, setAgent] = useState("");
  const [taskId, setTaskId] = useState("");
  const [problems, setProblems] = useState(false);
  const [hideOutput, setHideOutput] = useState(true);
  const [range, setRange] = useState<keyof typeof ranges>("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(200);
  const [older, setOlder] = useState<StudioEvent[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const agentOf = (event: StudioEvent) =>
    event.taskId ? byId.get(event.taskId)?.assignment?.instanceName : undefined;
  const all = useMemo(() => {
    const seen = new Set(events.map((event) => event.id));
    return [...older.filter((event) => !seen.has(event.id)), ...events];
  }, [events, older]);
  const agents = useMemo(
    () =>
      [
        ...new Set(all.map(agentOf).filter((name): name is string => !!name)),
      ].sort((a, b) => a.localeCompare(b)),
    [all, byId],
  );
  const logged = useMemo(() => {
    const ids = new Set(all.map((event) => event.taskId).filter(Boolean));
    return tasks.filter((task) => ids.has(task.id));
  }, [all, tasks]);
  // Reset paging when the filters change.
  useEffect(
    () => setShown(200),
    [category, agent, taskId, problems, hideOutput, range, query],
  );
  const matching = filterEvents(all, agentOf, {
    category,
    agent,
    taskId,
    problems,
    hideOutput,
    since: ranges[range] ? Date.now() - ranges[range] : 0,
    query,
  });
  const filtered =
    category !== "all" ||
    !!agent ||
    !!taskId ||
    problems ||
    range !== "all" ||
    !!query.trim();

  const loadOlder = async () => {
    setBusy(true);
    setNotice("");
    try {
      const before = Math.min(...all.map((event) => event.id));
      const page = await studioRequest<StudioEvent[]>(
        `/logs?before=${Number.isFinite(before) ? before : 0}&limit=1000`,
      );
      if (page.length < 1000) setExhausted(true);
      setOlder((old) => [...page.filter(inScope), ...old]);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    const text = matching
      .slice()
      .reverse()
      .map(
        (event) =>
          `${event.createdAt}\t${event.kind}\t${agentOf(event) || "-"}\t${
            (event.taskId && byId.get(event.taskId)?.reference) || "-"
          }\t${eventSummary(event).replace(/\s+/g, " ")}`,
      )
      .join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    link.download = `zarduk-log-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="activity-log">
      <div className="log-filters">
        <input
          type="search"
          aria-label="Search the log"
          placeholder="Search messages…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="Filter by agent"
          value={agent}
          onChange={(e) => setAgent(e.target.value)}
        >
          <option value="">All agents</option>
          {agents.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value={SYSTEM}>Zarduk itself (no agent)</option>
        </select>
        <select
          aria-label="Filter by task"
          value={taskId}
          onChange={(e) => setTaskId(e.target.value)}
        >
          <option value="">All tasks</option>
          {logged.map((task) => (
            <option key={task.id} value={task.id}>
              {task.reference ? `${task.reference} · ` : ""}
              {task.title.slice(0, 50)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter activity"
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
        >
          {Object.entries(categories).map(([id, item]) => (
            <option key={id} value={id}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by time"
          value={range}
          onChange={(e) => setRange(e.target.value as keyof typeof ranges)}
        >
          <option value="all">Any time</option>
          <option value="hour">Last hour</option>
          <option value="day">Last 24 hours</option>
          <option value="week">Last 7 days</option>
        </select>
        <label>
          <input
            type="checkbox"
            checked={problems}
            onChange={(e) => setProblems(e.target.checked)}
          />
          Problems only
        </label>
        <label title="Hides the line-by-line output of running agents. Errors stay visible.">
          <input
            type="checkbox"
            checked={hideOutput}
            disabled={category === "output"}
            onChange={(e) => setHideOutput(e.target.checked)}
          />
          Hide step-by-step output
        </label>
      </div>
      <div className="log-summary">
        <span className="subtle">
          {matching.length.toLocaleString()} of {all.length.toLocaleString()}{" "}
          events
          {matching.filter(isProblem).length
            ? ` · ${matching.filter(isProblem).length} problems`
            : ""}
        </span>
        {filtered && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setCategory("all");
              setAgent("");
              setTaskId("");
              setProblems(false);
              setRange("all");
              setQuery("");
            }}
          >
            Clear filters
          </button>
        )}
        <button
          type="button"
          className="text-button"
          disabled={!matching.length}
          onClick={download}
        >
          Download these
        </button>
      </div>
      <div className="log-rows" role="log" aria-label="Activity events">
        {matching.slice(0, shown).map((event) => {
          const task = event.taskId ? byId.get(event.taskId) : undefined;
          const name = agentOf(event);
          return (
            <div
              key={event.id}
              className={isProblem(event) ? "log-row problem" : "log-row"}
            >
              <time dateTime={event.createdAt}>{clock(event.createdAt)}</time>
              <span className="log-kind" title={event.kind}>
                {event.kind}
              </span>
              {name ? (
                <button
                  type="button"
                  className="log-agent"
                  title={`Show only ${name}`}
                  onClick={() => setAgent(name)}
                >
                  {name}
                </button>
              ) : (
                <span className="log-agent none">Zarduk</span>
              )}
              <span className="log-message">{eventSummary(event)}</span>
              {task && (
                <button
                  type="button"
                  className="text-button"
                  title={`Open ${task.title}`}
                  onClick={() => onOpenTask(task.id)}
                >
                  {task.reference || "View task"}
                </button>
              )}
            </div>
          );
        })}
        {!matching.length && (
          <p className="subtle log-empty-note">
            {all.length
              ? "Nothing matches these filters."
              : "No activity yet. Manager responses and task events will appear here."}
          </p>
        )}
      </div>
      <div className="log-summary">
        {matching.length > shown && (
          <button
            type="button"
            className="button"
            onClick={() => setShown(shown + 300)}
          >
            Show {Math.min(300, matching.length - shown)} more
          </button>
        )}
        <button
          type="button"
          className="button"
          disabled={busy || exhausted}
          title="The live view holds the newest events; this fetches earlier ones."
          onClick={() => void loadOlder()}
        >
          {exhausted
            ? "No older events"
            : busy
              ? "Loading…"
              : "Load older events"}
        </button>
        {notice && <span className="error-text">{notice}</span>}
      </div>
    </div>
  );
}
