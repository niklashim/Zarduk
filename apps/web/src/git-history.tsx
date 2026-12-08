import { useEffect, useMemo, useState } from "react";
import { studioRequest } from "./director.js";
import {
  layoutGraph,
  type GitHistory,
  type GitTaskLink,
  type GraphRow,
} from "../../../packages/shared/src/git-graph.js";
import "./git-history.css";

type CommitDetail = {
  hash: string;
  parents: string[];
  author: string;
  date: string;
  refs: string[];
  subject: string;
  body: string;
  files: { path: string; added: number | null; deleted: number | null }[];
  patch: string;
  patchTruncated: boolean;
};

const ROW = 30;
const LANE = 14;
const COLORS = 8;
const linkLabel: Record<GitTaskLink["link"], string> = {
  mentioned: "named in the commit message",
  files: "first commit of this task's files after it finished",
  base: "the task started from this commit",
};

const runTime = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return seconds >= 60
    ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    : `${seconds}s`;
};

function when(date: string) {
  const then = new Date(date);
  const days = Math.floor((Date.now() - then.getTime()) / 86400000);
  const time = then.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (days < 1 && then.getDate() === new Date().getDate())
    return `Today ${time}`;
  if (days < 7)
    return `${then.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return then.toLocaleDateString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** One row of the graph: lanes passing through, joining and branching. */
function Graph({ row, lanes }: { row: GraphRow; lanes: number }) {
  const x = (lane: number) => lane * LANE + LANE / 2;
  const mid = ROW / 2;
  const curve = (from: number, to: number, down: boolean) =>
    from === to
      ? `M${x(from)} ${down ? mid : 0}V${down ? ROW : mid}`
      : down
        ? `M${x(from)} ${mid}C${x(from)} ${ROW} ${x(to)} ${mid} ${x(to)} ${ROW}`
        : `M${x(from)} 0C${x(from)} ${mid} ${x(to)} 0 ${x(to)} ${mid}`;
  return (
    <svg
      className="git-graph"
      width={lanes * LANE}
      height={ROW}
      aria-hidden="true"
    >
      {row.through.map((lane) => (
        <path
          key={`t${lane}`}
          className={`git-lane c${lane % COLORS}`}
          d={`M${x(lane)} 0V${ROW}`}
        />
      ))}
      {row.joins.map((lane) => (
        <path
          key={`j${lane}`}
          className={`git-lane c${lane % COLORS}`}
          d={curve(lane, row.lane, false)}
        />
      ))}
      {row.branches.map((lane) => (
        <path
          key={`b${lane}`}
          className={`git-lane c${lane % COLORS}`}
          d={curve(row.lane, lane, true)}
        />
      ))}
      <circle
        className={`git-dot c${row.lane % COLORS}`}
        cx={x(row.lane)}
        cy={mid}
        r={4}
      />
    </svg>
  );
}

function TaskChips({
  links,
  onOpenTask,
}: {
  links: GitTaskLink[];
  onOpenTask: (id: string) => void;
}) {
  return (
    <>
      {links.map((task) => (
        <button
          key={`${task.id}-${task.link}`}
          type="button"
          className={`git-task ${task.link}`}
          title={`${task.title}: ${linkLabel[task.link]}. Open the task.`}
          onClick={(event) => {
            event.stopPropagation();
            onOpenTask(task.id);
          }}
        >
          {task.reference || task.title.slice(0, 24)}
        </button>
      ))}
    </>
  );
}

function Patch({ text }: { text: string }) {
  return (
    <pre className="git-patch">
      {text.split("\n").map((line, index) => (
        <span
          key={index}
          className={
            line.startsWith("+++") || line.startsWith("---")
              ? "file"
              : line.startsWith("diff --git")
                ? "head"
                : line.startsWith("@@")
                  ? "hunk"
                  : line.startsWith("+")
                    ? "add"
                    : line.startsWith("-")
                      ? "del"
                      : undefined
          }
        >
          {line + "\n"}
        </span>
      ))}
    </pre>
  );
}

/**
 * The project's Git history as a graph, with the tasks tied to each commit.
 * Read-only: nothing here commits, checks out or changes the repository.
 */
export function GitHistoryView({
  projectId,
  projectName,
  refreshKey,
  onOpenTask,
}: {
  projectId: string;
  projectName: string;
  /** Changes when a task finishes, so the view reloads. */
  refreshKey: string;
  onOpenTask: (id: string) => void;
}) {
  const [history, setHistory] = useState<GitHistory>();
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(200);
  const [query, setQuery] = useState("");
  const [onlyTasks, setOnlyTasks] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [detail, setDetail] = useState<CommitDetail>();
  const [detailError, setDetailError] = useState("");
  const [reload, setReload] = useState(0);
  const [options, setOptions] = useState<{
    check: string;
    epicBranches: boolean;
  }>();
  const [check, setCheck] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  /** A change the owner makes here; the list reloads afterwards. */
  const act = async (path: string, body: unknown) => {
    setBusy(true);
    setNotice("");
    try {
      await studioRequest(path, body);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
      setReload((value) => value + 1);
    }
  };

  useEffect(() => {
    setHistory(undefined);
    setSelected(undefined);
    setLimit(200);
  }, [projectId]);
  useEffect(() => {
    let current = true;
    setError("");
    void studioRequest<GitHistory>(
      `/projects/${encodeURIComponent(projectId)}/git/history?limit=${limit}`,
    )
      .then((value) => current && setHistory(value))
      .catch((e) => current && setError((e as Error).message));
    return () => {
      current = false;
    };
  }, [projectId, limit, refreshKey, reload]);
  useEffect(() => {
    setOptions(undefined);
    void studioRequest<{ check: string; epicBranches: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/git/options`,
    )
      .then((value) => {
        setOptions(value);
        setCheck(value.check);
      })
      .catch(() => undefined);
  }, [projectId, reload]);
  useEffect(() => {
    setDetail(undefined);
    setDetailError("");
    if (!selected) return;
    let current = true;
    void studioRequest<CommitDetail>(
      `/projects/${encodeURIComponent(projectId)}/git/commits/${selected}`,
    )
      .then((value) => current && setDetail(value))
      .catch((e) => current && setDetailError((e as Error).message));
    return () => {
      current = false;
    };
  }, [projectId, selected]);

  const graph = useMemo(
    () => layoutGraph(history?.commits || []),
    [history?.commits],
  );
  if (error) return <p className="error-text">{error}</p>;
  if (!history) return <p className="subtle">Loading history…</p>;
  if (!history.available)
    return (
      <p className="subtle">
        <strong>{projectName}</strong> isn't a Git repository yet. The first
        approved task that can change files saves a checkpoint and starts one;
        commits you make after that appear here.
      </p>
    );
  const needle = query.trim().toLowerCase();
  const filtering = !!needle || onlyTasks;
  const rows = history.commits
    .map((commit, index) => ({
      commit,
      row: graph.rows[index],
      links: history.links[commit.hash] || [],
    }))
    .filter(
      ({ commit, links }) =>
        (!onlyTasks || links.length > 0) &&
        (!needle ||
          [
            commit.subject,
            commit.author,
            commit.hash,
            ...commit.refs,
            ...commit.files,
            ...links.flatMap((task) => [task.reference || "", task.title]),
          ].some((text) => text.toLowerCase().includes(needle))),
    );
  return (
    <div className="git-history">
      <div className="git-toolbar">
        <span className="git-ref head" title="Current branch">
          {history.branch}
        </span>
        <input
          type="search"
          aria-label="Filter commits"
          placeholder="Filter by message, author, file, hash or task…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="git-toggle">
          <input
            type="checkbox"
            checked={onlyTasks}
            onChange={(e) => setOnlyTasks(e.target.checked)}
          />
          Only commits tied to tasks
        </label>
        <label
          className="git-toggle"
          title={
            history.commitMode === "off"
              ? "Committing finished tasks is turned off in Settings & Connectors."
              : "Checked: a finished task's changes wait here until you commit them. Unchecked: they are committed as soon as the task finishes."
          }
        >
          <input
            type="checkbox"
            checked={history.commitMode === "review"}
            disabled={busy || history.commitMode === "off"}
            onChange={(e) =>
              void act("/automation", {
                commitMode: e.target.checked ? "review" : "auto",
              })
            }
          />
          Review commits before they are made
        </label>
        <span className="subtle">
          {rows.length.toLocaleString()} of{" "}
          {history.commits.length.toLocaleString()}
          {history.more ? "+" : ""} commits
        </span>
      </div>
      {options && history.commitMode !== "off" && (
        <details className="git-options">
          <summary>
            Commit options
            <span className="subtle">
              {options.check ? `check: ${options.check}` : "no check"} ·{" "}
              {options.epicBranches
                ? "epics on their own branch"
                : "epics on the current branch"}
            </span>
          </summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(
                `/projects/${encodeURIComponent(projectId)}/git/options`,
                { check: check.trim(), epicBranches: options.epicBranches },
              );
            }}
          >
            <label htmlFor="git-check">
              Run this before each commit
              <small className="subtle">
                For example <code>npm test</code>. It runs in the project folder
                inside the worker. If it fails, the changes are not committed
                and wait here for you. Leave empty for no check.
              </small>
            </label>
            <input
              id="git-check"
              type="text"
              maxLength={300}
              spellCheck={false}
              placeholder="npm test"
              value={check}
              onChange={(e) => setCheck(e.target.value)}
            />
            <button
              type="submit"
              className="button"
              disabled={busy || check.trim() === options.check}
            >
              Save
            </button>
          </form>
          <label className="git-toggle">
            <input
              type="checkbox"
              checked={options.epicBranches}
              disabled={busy}
              onChange={(e) =>
                void act(
                  `/projects/${encodeURIComponent(projectId)}/git/options`,
                  { check: options.check, epicBranches: e.target.checked },
                )
              }
            />
            Give each epic its own branch
          </label>
          <p className="subtle">
            An epic's stages are committed to <code>zarduk/epic-…</code>,
            started from the branch you are on. When you approve and close the
            epic, the branch is merged back and kept. Standalone tasks commit to
            whichever branch is checked out.
          </p>
        </details>
      )}
      {notice && (
        <p role="status" className="error-text">
          {notice}
        </p>
      )}
      {history.review.length > 0 && (
        <section className="git-review" aria-label="Commits waiting for review">
          <h3>Waiting for your review · {history.review.length}</h3>
          <ul>
            {history.review.map((task) => (
              <li key={task.id}>
                <div>
                  <TaskChips links={[task]} onOpenTask={onOpenTask} />
                  <strong>{task.title}</strong>
                  <span className="subtle">
                    {task.agent ? `${task.agent} · ` : ""}
                    {task.files.length}
                    {task.files.length === 30 ? "+" : ""} file
                    {task.files.length === 1 ? "" : "s"}
                    {task.failed ? " · the last commit attempt failed" : ""}
                  </span>
                </div>
                <code>{task.files.slice(0, 6).join("  ")}</code>
                {task.check && (
                  <details>
                    <summary className="error-text">
                      The check “{task.check.command}” did not pass
                    </summary>
                    <pre className="git-body">{task.check.output}</pre>
                  </details>
                )}
                <div className="org-actions">
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() =>
                      void act(`/tasks/${task.id}/commit`, {
                        decision: "commit",
                      })
                    }
                  >
                    Commit
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    title="Leaves the files as they are, uncommitted."
                    onClick={() =>
                      void act(`/tasks/${task.id}/commit`, { decision: "skip" })
                    }
                  >
                    Don't commit
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => onOpenTask(task.id)}
                  >
                    Open task
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {history.uncommitted.length > 0 && !filtering && (
        <details className="git-uncommitted">
          <summary>
            <span className="git-dot-inline" />
            Uncommitted changes · {history.uncommitted.length}
            {history.uncommitted.length === 200 ? "+" : ""} file
            {history.uncommitted.length === 1 ? "" : "s"}
            <TaskChips
              links={history.pending.slice(0, 6)}
              onOpenTask={onOpenTask}
            />
            {history.pending.length > 6 && (
              <span className="subtle">
                +{history.pending.length - 6} more tasks
              </span>
            )}
          </summary>
          <pre>{history.uncommitted.join("\n")}</pre>
          {history.pending.length > 0 && (
            <p className="subtle">
              The tasks shown changed files that no commit includes yet.
            </p>
          )}
        </details>
      )}
      {!history.commits.length && (
        <p className="subtle">No commits yet in this repository.</p>
      )}
      <div className="git-layout">
        <ol className="git-rows" aria-label="Commits, newest first">
          {rows.map(({ commit, row, links }) => (
            <li key={commit.hash}>
              <div
                className={
                  selected === commit.hash ? "git-row selected" : "git-row"
                }
                onClick={() =>
                  setSelected(
                    selected === commit.hash ? undefined : commit.hash,
                  )
                }
              >
                {/* Lines only connect when every commit is listed. */}
                {filtering ? (
                  <span className="git-dot-inline" />
                ) : (
                  <Graph row={row} lanes={graph.lanes} />
                )}
                <span className="git-subject">
                  {commit.refs.map((ref) => (
                    <span
                      key={ref}
                      className={
                        ref.startsWith("HEAD")
                          ? "git-ref head"
                          : ref.startsWith("tag: ")
                            ? "git-ref tag"
                            : "git-ref"
                      }
                    >
                      {ref.replace(/^tag: /, "")}
                    </span>
                  ))}
                  {/* The row is clickable; this button is its keyboard target. */}
                  <button
                    type="button"
                    className="git-message"
                    aria-expanded={selected === commit.hash}
                    title="Show this commit's files and diff"
                  >
                    <span>{commit.subject || "(no message)"}</span>
                  </button>
                  <TaskChips links={links} onOpenTask={onOpenTask} />
                </span>
                <span className="git-author">{commit.author}</span>
                <time
                  dateTime={commit.date}
                  title={new Date(commit.date).toLocaleString()}
                >
                  {when(commit.date)}
                </time>
                <code>{commit.hash.slice(0, 7)}</code>
              </div>
            </li>
          ))}
        </ol>
        {selected && (
          <aside className="git-detail" aria-label="Commit details">
            {detailError && <p className="error-text">{detailError}</p>}
            {!detail && !detailError && <p className="subtle">Loading…</p>}
            {detail && (
              <>
                <h3>{detail.subject || "(no message)"}</h3>
                <p className="subtle">
                  {detail.author} · {new Date(detail.date).toLocaleString()} ·{" "}
                  <code>{detail.hash.slice(0, 12)}</code>
                  {detail.parents.length > 1 &&
                    ` · merge of ${detail.parents.length} parents`}
                </p>
                {detail.body && <pre className="git-body">{detail.body}</pre>}
                {(history.links[detail.hash] || []).length > 0 && (
                  <ul className="git-linked">
                    {history.links[detail.hash].map((task) => (
                      <li key={`${task.id}-${task.link}`}>
                        <TaskChips links={[task]} onOpenTask={onOpenTask} />
                        <span>
                          {task.title}{" "}
                          <span className="subtle">
                            ({linkLabel[task.link]}
                            {task.agent ? ` · ${task.agent}` : ""}
                            {task.durationMs !== undefined
                              ? ` · ran ${runTime(task.durationMs)}`
                              : ""}
                            )
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <ul className="git-files">
                  {detail.files.map((file) => (
                    <li key={file.path}>
                      <span className="add">
                        {file.added === null ? "bin" : `+${file.added}`}
                      </span>
                      <span className="del">
                        {file.deleted === null ? "" : `−${file.deleted}`}
                      </span>
                      <code>{file.path}</code>
                    </li>
                  ))}
                </ul>
                {detail.patch ? (
                  <Patch text={detail.patch} />
                ) : (
                  <p className="subtle">
                    {detail.parents.length > 1
                      ? "A merge commit without changes of its own."
                      : "No text changes to show."}
                  </p>
                )}
                {detail.patchTruncated && (
                  <p className="subtle">
                    The diff is long; only its first part is shown.
                  </p>
                )}
              </>
            )}
          </aside>
        )}
      </div>
      {history.more && (
        <button
          type="button"
          className="button"
          onClick={() => setLimit((value) => Math.min(2000, value + 300))}
          disabled={limit >= 2000}
        >
          {limit >= 2000
            ? "Showing the newest 2,000 commits"
            : "Load older commits"}
        </button>
      )}
    </div>
  );
}
