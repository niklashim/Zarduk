export type Member = { id: string; name: string };

export function completion(draft: string, caret: number) {
  const prefix = draft.slice(0, caret);
  const bare = /(?:^|[^\w#@-])(epic-[\w-]*)$/i.exec(prefix);
  if (bare)
    return {
      kind: "epic",
      query: bare[1],
      start: caret - bare[1].length,
    } as const;
  const tag = /(?:^|[\s(])([@#])([^@#\n]{0,80})$/.exec(prefix);
  if (tag)
    return {
      kind: tag[1] === "@" ? "agent" : "epic",
      query: tag[2],
      start: caret - tag[2].length - 1,
    } as const;
}

export function typedMentions(content: string, members: Member[]) {
  const found: { member: Member; start: number; length: number }[] = [];
  for (const match of content.matchAll(/(?:^|\s)@([\w-]+)/g)) {
    const token = match[1].toLowerCase();
    const rest = content
      .slice(match.index + match[0].indexOf("@") + 1)
      .toLowerCase();
    const exact = members.find((member) => member.id.toLowerCase() === token);
    const byName = members.filter((member) => {
      const name = member.name.toLowerCase();
      return rest.startsWith(name) && !/[\w-]/.test(rest[name.length] || "");
    });
    const byFirstName = members.filter(
      (member) => member.name.toLowerCase().split(/\s+/)[0] === token,
    );
    const member =
      exact ||
      (byName.length === 1 ? byName[0] : undefined) ||
      (byFirstName.length === 1 ? byFirstName[0] : undefined);
    if (member)
      found.push({
        member,
        start: match.index + match[0].indexOf("@"),
        length:
          1 +
          (exact || !byName.includes(member)
            ? match[1].length
            : member.name.length),
      });
  }
  return found;
}
