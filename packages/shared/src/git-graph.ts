/** One commit as the history view shows it. */
export type GitCommit = {
  hash: string;
  parents: string[];
  author: string;
  /** ISO 8601 author date. */
  date: string;
  /** Branch, tag and HEAD names pointing at this commit. */
  refs: string[];
  subject: string;
  /** Paths changed, relative to the repository root (empty for merges). */
  files: string[];
};

/** How a task is tied to a commit. */
export type GitTaskLink = {
  id: string;
  reference?: string;
  title: string;
  /**
   * "mentioned": the commit message names the task or its epic.
   * "files": the first commit after the task finished that touches files the
   * task changed, so it very likely contains the task's work.
   * "base": the commit the task started from (its pre-run checkpoint).
   */
  link: "mentioned" | "files" | "base";
  /** Who ran it, and for how long, when the task has run. */
  agent?: string;
  finishedAt?: string;
  durationMs?: number;
};

export type GitHistory = {
  available: boolean;
  branch: string | null;
  /** `git status --short` lines for uncommitted work. */
  uncommitted: string[];
  commits: GitCommit[];
  /** More commits exist beyond the ones returned. */
  more: boolean;
  /** Task links by commit hash. */
  links: Record<string, GitTaskLink[]>;
  /** Finished tasks whose changes are in no commit yet. */
  pending: GitTaskLink[];
  /** What happens to a finished task's changes (Settings). */
  commitMode: "auto" | "review" | "off";
  /** Finished tasks waiting for the owner's decision before they are committed. */
  review: (GitTaskLink & {
    files: string[];
    failed: boolean;
    /** The project's check command that did not pass, with its output. */
    check?: { command: string; output: string };
  })[];
};

export type GraphRow = {
  /** Lane (column) of this commit's dot. */
  lane: number;
  /** Lanes that run straight through this row. */
  through: number[];
  /** Lanes arriving from above that end at this commit. */
  joins: number[];
  /** Lanes leaving this commit downwards, one per parent. */
  branches: number[];
};

/**
 * Lay commits out in lanes for a history graph. `commits` are newest first, as
 * `git log` lists them. Each lane holds the hash it is waiting for; a commit
 * takes the lane waiting for it, and its parents continue below. Lanes keep
 * their column for their whole life, so lines only bend at a commit.
 */
export function layoutGraph(commits: Pick<GitCommit, "hash" | "parents">[]): {
  rows: GraphRow[];
  lanes: number;
} {
  const waiting: (string | null)[] = [];
  const rows: GraphRow[] = [];
  let width = 0;
  const free = () => {
    const at = waiting.indexOf(null);
    if (at >= 0) return at;
    waiting.push(null);
    return waiting.length - 1;
  };
  for (const commit of commits) {
    const joins = waiting.flatMap((hash, lane) =>
      hash === commit.hash ? [lane] : [],
    );
    const lane = joins.length ? joins[0] : free();
    const through = waiting.flatMap((hash, at) =>
      hash !== null && hash !== commit.hash ? [at] : [],
    );
    for (const at of joins) waiting[at] = null;
    waiting[lane] = null;
    const branches: number[] = [];
    commit.parents.forEach((parent, index) => {
      let at: number;
      if (index === 0) {
        // The first parent always continues in this commit's lane, so a
        // branch stays in one column. If another lane waits for the same
        // commit, the two meet there.
        at = lane;
        waiting[at] = parent;
      } else {
        // A merged-in parent: use the lane already waiting for it, or open one.
        at = waiting.indexOf(parent);
        if (at < 0) {
          at = free();
          waiting[at] = parent;
        }
      }
      if (!branches.includes(at)) branches.push(at);
    });
    width = Math.max(width, waiting.length, lane + 1);
    rows.push({ lane, through, joins, branches });
    while (waiting.length && waiting[waiting.length - 1] === null)
      waiting.pop();
  }
  return { rows, lanes: Math.max(1, width) };
}
