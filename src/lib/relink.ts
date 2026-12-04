import { applyEdit, pasteRangesFromTags, tagsFromPasteRanges, type PasteRange } from "./provenance";
import type { WritingStats } from "../types";

// Keeps [[links]] pointing at the right note when notes are renamed or
// moved. This runs in the app, not the database: the app rewrites the
// linking notes' text and saves them like any other edit, so every rule on
// saving (versions, conflict copies, revisions) applies to them unchanged.
//
// Kept free of imports from vaultSync so the sync layer can use it.

const WIKILINK = /\[\[([^\]\n|#]+)((?:#[^\]\n|]*)?(?:\|[^\]\n]+)?)\]\]/g;
// Characters a link target can't contain.
const UNLINKABLE = /[\]\[|#\n]/;

function stripExt(path: string): string {
  return path.replace(/\.md$/i, "");
}

function titleOf(path: string): string {
  return stripExt(path.slice(path.lastIndexOf("/") + 1));
}

// A link resolves to the note whose path matches, else to the first note
// with that title anywhere in the vault.
export function resolveLink(target: string, paths: string[]): string | null {
  const wanted = stripExt(target).toLowerCase();
  const byPath = paths.find((p) => stripExt(p).toLowerCase() === wanted);
  if (byPath) return byPath;
  return paths.find((p) => titleOf(p).toLowerCase() === wanted) ?? null;
}

// Where code (fenced blocks and inline spans) sits in the text: links in
// code are examples, not links, and are left alone.
function codeRanges(body: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const m of body.matchAll(/```[\s\S]*?```/g)) ranges.push([m.index!, m.index! + m[0].length]);
  const inFence = (i: number) => ranges.some(([s, e]) => i >= s && i < e);
  for (const m of body.matchAll(/`[^`\n]*`/g)) {
    if (!inFence(m.index!)) ranges.push([m.index!, m.index! + m[0].length]);
  }
  return ranges;
}

// The text a link to `to` should use, in the style the old link was
// written in: by path if it named a folder, else by title — unless the
// title alone would now lead to a different note.
function newTarget(oldTarget: string, to: string, newPaths: string[]): string | null {
  const keepExt = /\.md$/i.test(oldTarget);
  const byPath = stripExt(to) + (keepExt ? ".md" : "");
  let text = byPath;
  if (!oldTarget.includes("/")) {
    const title = titleOf(to) + (keepExt ? ".md" : "");
    if (resolveLink(title, newPaths) === to) text = title;
  }
  if (resolveLink(text, newPaths) !== to || UNLINKABLE.test(text)) return null;
  return text;
}

export interface RelinkInput {
  body: string;
  stats: WritingStats;
  pasteRanges: PasteRange[];
}

// Rewrites the links in a note that pointed (among `oldPaths`) at a note in
// `moves`, so they point at its new path (among `newPaths`). Returns null
// if nothing needed changing.
//
// The new target text takes the place of the old one in the writing
// record: it counts as pasted only if the text it replaces was pasted, so
// a rename neither raises nor lowers a note's score.
export function relinkNote(
  note: RelinkInput,
  moves: Map<string, string>,
  oldPaths: string[],
  newPaths: string[]
): RelinkInput | null {
  const code = codeRanges(note.body);
  const edits: { start: number; end: number; text: string }[] = [];

  for (const m of note.body.matchAll(WIKILINK)) {
    const start = m.index! + 2;
    if (code.some(([s, e]) => start >= s && start < e)) continue;
    const raw = m[1];
    const target = raw.trim();
    const from = resolveLink(target, oldPaths);
    const to = from === null ? undefined : moves.get(from);
    if (to === undefined) continue;
    const text = newTarget(target, to, newPaths);
    if (text === null || text === target) continue;
    // Keep any spaces the writer put around the target.
    const lead = raw.length - raw.trimStart().length;
    edits.push({ start: start + lead, end: start + lead + target.length, text });
  }
  if (edits.length === 0) return null;

  let body = note.body;
  let tags = tagsFromPasteRanges(body.length, note.pasteRanges);
  let pastedChars = note.stats.pastedChars;
  // Back to front, so earlier offsets stay valid.
  for (let k = edits.length - 1; k >= 0; k--) {
    const { start, end, text } = edits[k];
    const wasPasted = tags.subarray(start, end).some((t) => t === 1);
    const { next, removedPastedChars } = applyEdit(tags, start, end, text.length, wasPasted);
    tags = next;
    pastedChars = Math.max(0, pastedChars - removedPastedChars) + (wasPasted ? text.length : 0);
    body = body.slice(0, start) + text + body.slice(end);
  }

  return {
    body,
    stats: { ...note.stats, pastedChars },
    pasteRanges: pasteRangesFromTags(tags),
  };
}
