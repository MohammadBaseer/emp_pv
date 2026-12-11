// Chooses which of an employee's notes a run or a chat reply is given. While all of them fit in the
// budget, all are given. Beyond that, pinned notes are always given, and of the others the ones that
// best match the request, ranked as the documents are (knowledge-search.service.ts): by words, and by meaning too
// when vectors are available.
import { bm25, closest, fuse, words } from "./knowledge-search.service.js";

/** Notes are short, so this holds a few dozen of them. */
export const NOTES_BUDGET_CHARS = 4_000;

export interface Note { content: string; pinned: boolean }

/** The vector of the question, and one per note, in the order of the notes given. A note without one is ranked by words only. */
export interface NoteMeaning { query: number[]; notes: (number[] | undefined)[] }

/** How many notes the meaning ranking puts forward. */
const MEANING_TOP = 6;

/** `notes` come pinned first, then newest first; that order is kept. */
export function chooseNotes<T extends Note>(notes: T[], query: string, budget = NOTES_BUDGET_CHARS, meaning?: NoteMeaning): { given: T[]; left: number } {
  const size = (list: T[]) => list.reduce((total, n) => total + n.content.length, 0);
  if (size(notes) <= budget) return { given: notes, left: 0 };

  const pinned = notes.filter((n) => n.pinned);
  const others = notes.filter((n) => !n.pinned);
  let room = budget - size(pinned);
  const scores = bm25(others.map((n) => words(n.content)), query);
  const byWords = others.flatMap((_, i) => (scores[i] > 0 ? [i] : [])).sort((a, b) => scores[b] - scores[a] || a - b);
  const byMeaning = meaning ? closest(others.map((n) => meaning.notes[notes.indexOf(n)]), meaning.query, MEANING_TOP) : [];
  const fused = fuse([byWords, byMeaning]);
  const order = others.map((n, i) => ({ n, score: fused.get(i) ?? 0, i }));
  // Matching notes first, best first; the rest after them, newest first, so that nothing matching still gives something.
  order.sort((a, b) => (b.score > 0 ? 1 : 0) - (a.score > 0 ? 1 : 0) || b.score - a.score || a.i - b.i);
  const taken = new Set<T>();
  for (const { n } of order) {
    if (n.content.length > room) continue;
    taken.add(n);
    room -= n.content.length;
  }
  const given = notes.filter((n) => n.pinned || taken.has(n));
  return { given, left: notes.length - given.length };
}

/** The block for a prompt; `intro` says what the notes are and when to follow them. */
export function describeNotes(chosen: { given: Note[]; left: number }, intro: string): string | undefined {
  if (!chosen.given.length) return undefined;
  const lines = chosen.given.map((n) => `- ${n.content}`).join("\n");
  const more = chosen.left ? `\n(${chosen.left} more ${chosen.left === 1 ? "note is" : "notes are"} kept but not shown, because ${chosen.left === 1 ? "it does" : "they do"} not seem to relate to this request.)` : "";
  return `${intro}\n${lines}${more}`;
}
