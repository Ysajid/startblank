import type { PasteRange } from "./provenance";
import type { FontName, ThemeName, WritingStats } from "../types";
import { isAmbientSound, type AmbientSound } from "./ambient";

const DRAFT_KEY = "startblank.draft";
const PREFS_KEY = "startblank.prefs";

export interface Draft {
  content: string;
  stats: WritingStats;
  pasteRanges: PasteRange[];
}

export interface Prefs {
  theme: ThemeName;
  font: FontName;
  // Whether pasted text is highlighted while writing. It's counted either way.
  showPasted: boolean;
  // Whether the details panel lists the note's headings.
  showToc: boolean;
  // Blank mode: the background sound, its volume (0–1) and key clicks.
  ambient: AmbientSound;
  ambientVolume: number;
  typingSound: boolean;
  typingVolume: number;
}

const DEFAULT_PREFS: Prefs = {
  theme: "light",
  font: "typewriter",
  showPasted: true,
  showToc: true,
  ambient: "off",
  ambientVolume: 0.5,
  typingSound: false,
  typingVolume: 0.7,
};

export function loadDraft(): Draft | null {
  const raw = localStorage.getItem(DRAFT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.content !== "string") return null;
    return {
      content: parsed.content,
      stats: parsed.stats ?? { keystrokes: 0, edits: 0, pasteEvents: 0, pastedChars: 0 },
      pasteRanges: Array.isArray(parsed.pasteRanges) ? parsed.pasteRanges : [],
    };
  } catch {
    return null;
  }
}

export function saveDraft(draft: Draft): void {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export function clearDraft(): void {
  localStorage.removeItem(DRAFT_KEY);
}

export function loadPrefs(): Prefs {
  const raw = localStorage.getItem(PREFS_KEY);
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw);
    return {
      theme: parsed.theme ?? DEFAULT_PREFS.theme,
      font: parsed.font ?? DEFAULT_PREFS.font,
      showPasted: parsed.showPasted ?? DEFAULT_PREFS.showPasted,
      showToc: parsed.showToc ?? DEFAULT_PREFS.showToc,
      ambient: isAmbientSound(parsed.ambient) ? parsed.ambient : DEFAULT_PREFS.ambient,
      ambientVolume:
        typeof parsed.ambientVolume === "number" ? Math.max(0, Math.min(1, parsed.ambientVolume)) : DEFAULT_PREFS.ambientVolume,
      typingSound: parsed.typingSound ?? DEFAULT_PREFS.typingSound,
      typingVolume:
        typeof parsed.typingVolume === "number" ? Math.max(0, Math.min(1, parsed.typingVolume)) : DEFAULT_PREFS.typingVolume,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Prefs): void {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

// A saved theme preference always wins; with none yet, follow the system
// setting rather than hard-coding light — used for any screen that isn't
// showing a specific published document (which carries its own theme).
export function resolveInitialTheme(): ThemeName {
  const hasSavedTheme = localStorage.getItem(PREFS_KEY) !== null;
  if (hasSavedTheme) return loadPrefs().theme;
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  return prefersDark ? "dark" : "light";
}
