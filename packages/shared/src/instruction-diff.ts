// A bounded single-hunk line diff. Replacements include unchanged interior lines;
// common prefixes/suffixes are collapsed to three lines of review context.
export function instructionDiff(before: string, after: string) {
  const old = before.split("\n"),
    next = after.split("\n");
  let start = 0;
  while (
    start < old.length &&
    start < next.length &&
    old[start] === next[start]
  )
    start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old[old.length - end - 1] === next[next.length - end - 1]
  )
    end++;
  const contextStart = Math.max(0, start - 3);
  return [
    "--- current agent.md",
    "+++ proposed agent.md",
    `@@ -${contextStart + 1},${old.length - contextStart - Math.max(0, end - 3)} +${contextStart + 1},${next.length - contextStart - Math.max(0, end - 3)} @@`,
    ...old.slice(contextStart, start).map((line) => " " + line),
    ...old.slice(start, old.length - end).map((line) => "-" + line),
    ...next.slice(start, next.length - end).map((line) => "+" + line),
    ...old
      .slice(old.length - end, old.length - end + 3)
      .map((line) => " " + line),
  ].join("\n");
}
