import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { DEFAULT_STYLES } from "../../supabase/functions/assistant/styles";
import { MAX_NOTE_STYLES, type NoteStyles } from "./noteStyles";

// The writer's own profile: a name, a short bio, and the styles they write
// in (a few words each on how they sound for a kind of piece). Kept in the
// account's user metadata, so it follows them to every device without a
// table of its own.

export interface WritingStyle {
  name: string;
  description: string;
}

export interface Profile {
  displayName: string;
  bio: string;
  styles: WritingStyle[];
}

const MAX_STYLES = 12;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function readProfile(user: User): Profile {
  const meta = user.user_metadata ?? {};
  const styles = Array.isArray(meta.writing_styles) ? meta.writing_styles : [];
  return {
    displayName: text(meta.display_name, 80),
    bio: text(meta.bio, 2000),
    styles: styles
      .filter((s: unknown): s is Record<string, unknown> => typeof s === "object" && s !== null)
      .map((s) => ({ name: text(s.name, 60), description: text(s.description, 600) }))
      .slice(0, MAX_STYLES),
  };
}

export async function saveProfile(profile: Profile): Promise<void> {
  const styles = profile.styles
    .map((s) => ({ name: s.name.trim(), description: s.description.trim() }))
    .filter((s) => s.name || s.description)
    .slice(0, MAX_STYLES);
  const { error } = await supabase.auth.updateUser({
    data: {
      display_name: profile.displayName.trim(),
      bio: profile.bio.trim(),
      writing_styles: styles,
    },
  });
  if (error) throw new Error(error.message);
}

export { MAX_STYLES, DEFAULT_STYLES };

// The defaults the writer hasn't replaced with a style of their own by the
// same name (the assistant then uses theirs).
export function defaultStylesBesides(own: WritingStyle[]): WritingStyle[] {
  const names = new Set(own.map((s) => s.name.trim()));
  return DEFAULT_STYLES.filter((s) => !names.has(s.name));
}


export { type NoteStyles, readNoteStyles, moveNoteStyles, dropNoteStyles } from "./noteStyles";

// Saved whole; the server keeps the other metadata keys as they are.
export async function saveNoteStyles(styles: NoteStyles): Promise<void> {
  const entries = Object.entries(styles).slice(-MAX_NOTE_STYLES);
  const { error } = await supabase.auth.updateUser({ data: { note_styles: Object.fromEntries(entries) } });
  if (error) throw new Error(error.message);
}

// Daily notes: the folder where "Today" keeps a note per day, named by date
// (2026-12-19.md). Kept with the account, like the profile.
export const DEFAULT_DAILY_FOLDER = "Daily";

// A folder path as the vault takes it: no empty or hidden parts, no
// slashes at either end. "" is the top of the vault.
export function cleanFolder(raw: string): string {
  return raw
    .split(/[\\/]/)
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith("."))
    .join("/");
}

export function readDailyFolder(user: User): string {
  const value = user.user_metadata?.daily_folder;
  return typeof value === "string" ? cleanFolder(value) : DEFAULT_DAILY_FOLDER;
}

export async function saveDailyFolder(folder: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ data: { daily_folder: cleanFolder(folder) } });
  if (error) throw new Error(error.message);
}

// Today's date as a note name, in the writer's own time zone.
export function todayName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
