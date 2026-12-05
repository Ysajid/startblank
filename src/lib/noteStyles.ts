import type { User } from "@supabase/supabase-js";

// The style picked for each note, by path, so Mirror keeps writing toward it
// on the next visit and on other devices. Also in the user metadata; a
// style that's since been deleted from the profile just reads as none.
export type NoteStyles = Record<string, string>;

export const MAX_NOTE_STYLES = 1000;

export function readNoteStyles(user: User): NoteStyles {
  const raw = user.user_metadata?.note_styles;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: NoteStyles = {};
  for (const [path, style] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof style === "string" && style) out[path] = style.slice(0, 60);
  }
  return out;
}

// After renaming a note, or a folder (every note under it moves too).
export function moveNoteStyles(styles: NoteStyles, from: string, to: string): NoteStyles {
  let changed = false;
  const out: NoteStyles = {};
  for (const [path, style] of Object.entries(styles)) {
    const moved = path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
    if (moved !== path) changed = true;
    out[moved] = style;
  }
  return changed ? out : styles;
}

// After deleting a note, or a folder and the notes in it.
export function dropNoteStyles(styles: NoteStyles, path: string): NoteStyles {
  const out = Object.fromEntries(Object.entries(styles).filter(([p]) => p !== path && !p.startsWith(`${path}/`)));
  return Object.keys(out).length === Object.keys(styles).length ? styles : out;
}
