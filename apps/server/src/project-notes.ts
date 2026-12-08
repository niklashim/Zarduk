import { randomUUID } from "node:crypto";
import type { Task } from "../../../packages/shared/src/types.js";
import {
  containsSecrets,
  redactSecrets,
} from "../../../packages/shared/src/secrets.js";
import type { Store } from "./store.js";

/**
 * Project notes: lasting facts an agent learned while working ("tests run
 * with npm test", "API routes live in src/routes"). Agents may end a report
 * with a PROJECT NOTES section; Zarduk collects those lines as suggestions,
 * and only the ones the owner accepts are added to AGENTS.md. Agents can
 * never edit AGENTS.md themselves.
 */
export type NoteSuggestion = {
  id: string;
  text: string;
  taskId: string;
  reference?: string;
  agent?: string;
  createdAt: string;
};

export const NOTES_REQUEST =
  "\n\nPROJECT NOTES: If you learned a lasting fact about this project that the next agent would otherwise have to rediscover (a command that works, where something lives, a rule the code follows), end your report with a line `PROJECT NOTES:` followed by at most two `- ` bullets of one short sentence each. Leave the section out when there is nothing new. Never put task results, opinions or secrets there.";
export const LEARNED_HEADING = "## Learned from tasks";

const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[`*_"'.]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The bullets of the last PROJECT NOTES section in a report (at most two). */
export function parseNotes(report: string | undefined) {
  if (!report) return [];
  const at = report.toUpperCase().lastIndexOf("PROJECT NOTES:");
  if (at < 0) return [];
  const notes: string[] = [];
  for (const line of report.slice(at + 14).split("\n")) {
    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+?)\s*$/)?.[1];
    if (!bullet) {
      // The section ends at the first line that is not a bullet.
      if (line.trim() && notes.length) break;
      if (line.trim() && !notes.length && !/^\s*$/.test(line)) break;
      continue;
    }
    const text = bullet.replace(/\s+/g, " ");
    if (
      text.length >= 12 &&
      text.length <= 220 &&
      !containsSecrets(text) &&
      !/^(none|n\/a|nothing)\b/i.test(text)
    )
      notes.push(text);
    if (notes.length === 2) break;
  }
  return notes;
}

const key = (projectId: string) => `guidance:suggestions:${projectId}`;
export const suggestions = (store: Store, projectId: string) =>
  store.setting<NoteSuggestion[]>(key(projectId), []);
/** Notes already decided (accepted or dismissed), so they are not offered again. */
const decidedKey = (projectId: string) => `guidance:decided:${projectId}`;

/** Keep the new notes of a finished task as suggestions. Returns how many. */
export function collectNotes(store: Store, task: Task, guidance: string) {
  const found = parseNotes(task.result);
  if (!found.length) return 0;
  const current = suggestions(store, task.projectId);
  const known = new Set([
    ...current.map((s) => normal(s.text)),
    ...store.setting<string[]>(decidedKey(task.projectId), []),
  ]);
  const have = normal(guidance);
  const added = found
    .filter((text) => !known.has(normal(text)) && !have.includes(normal(text)))
    .map((text): NoteSuggestion => ({
      id: randomUUID(),
      text: redactSecrets(text),
      taskId: task.id,
      reference: task.reference,
      agent: task.assignment?.instanceName,
      createdAt: new Date().toISOString(),
    }));
  if (!added.length) return 0;
  // Newest first; old undecided ones fall off rather than pile up.
  store.saveSetting(key(task.projectId), [...added, ...current].slice(0, 30));
  return added.length;
}

/** Take a suggestion off the list and remember it was decided. */
export function decideNote(store: Store, projectId: string, id: string) {
  const current = suggestions(store, projectId);
  const note = current.find((s) => s.id === id);
  if (!note) return undefined;
  store.saveSetting(
    key(projectId),
    current.filter((s) => s.id !== id),
  );
  store.saveSetting(
    decidedKey(projectId),
    [
      normal(note.text),
      ...store.setting<string[]>(decidedKey(projectId), []),
    ].slice(0, 300),
  );
  return note;
}

/** AGENTS.md with the note added under the "Learned from tasks" heading. */
export function withNote(markdown: string, text: string) {
  const line = `- ${text}`;
  const at = markdown.indexOf(LEARNED_HEADING);
  if (at < 0)
    return `${markdown.trimEnd()}${markdown.trim() ? "\n\n" : ""}${LEARNED_HEADING}\n\n${line}\n`;
  // Append at the end of that section (before the next heading, if any).
  const rest = markdown.slice(at + LEARNED_HEADING.length);
  const next = rest.search(/\n#{1,6}\s/);
  const section = next < 0 ? rest : rest.slice(0, next);
  const tail = next < 0 ? "" : rest.slice(next);
  return `${markdown.slice(0, at)}${LEARNED_HEADING}${section.trimEnd()}\n${line}\n${tail}`;
}
