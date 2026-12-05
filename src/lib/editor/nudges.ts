import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";

// Ctrl+Space: a few short questions from Mirror to keep writing from where
// the cursor is, shown in muted text just below the cursor's line. They are
// a widget, never part of the text, so they don't touch the note or its
// hand-writing record. They stay while the writer writes, and go on Escape,
// their ✕, the next Ctrl+Space, or leaving the note.

export type Nudge =
  | { pos: number; status: "loading" }
  | { pos: number; status: "ready"; questions: string[] }
  | { pos: number; status: "error"; message: string };

export const setNudge = StateEffect.define<Nudge | null>();

class NudgeWidget extends WidgetType {
  constructor(readonly nudge: Nudge) {
    super();
  }
  eq(other: NudgeWidget) {
    return JSON.stringify(other.nudge) === JSON.stringify(this.nudge);
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-nudge";
    box.setAttribute("aria-live", "polite");
    const n = this.nudge;
    if (n.status === "loading") {
      box.append(line("Mirror is thinking…"));
    } else if (n.status === "error") {
      box.append(line(n.message));
    } else {
      for (const q of n.questions) box.append(line(q));
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "cm-nudge-close";
    close.textContent = "✕";
    close.title = "Clear (Esc)";
    close.setAttribute("aria-label", "Clear Mirror's questions");
    close.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ effects: setNudge.of(null) });
    });
    box.append(close);
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

function line(text: string) {
  const p = document.createElement("div");
  p.className = "cm-nudge-line";
  p.textContent = text;
  return p;
}

const nudgeField = StateField.define<Nudge | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (!e.is(setNudge)) continue;
      // An answer lands where its "thinking…" line went since, and not at
      // all if the writer cleared that line meanwhile.
      if (!e.value || e.value.status === "loading") return e.value;
      return value ? { ...e.value, pos: value.pos } : null;
    }
    if (value && tr.docChanged) return { ...value, pos: tr.changes.mapPos(value.pos, 1) };
    return value;
  },
});

// Block widgets have to come from a state field, so the decorations are
// built here with the document at hand (the line end of the cursor's line).
const nudgeDecorations = EditorView.decorations.compute([nudgeField, "doc"], (state) => {
  const nudge = state.field(nudgeField);
  if (!nudge) return Decoration.none;
  const end = state.doc.lineAt(Math.min(nudge.pos, state.doc.length)).to;
  return Decoration.set([Decoration.widget({ widget: new NudgeWidget(nudge), block: true, side: 1 }).range(end)]);
});

export function hasNudge(view: EditorView): boolean {
  return view.state.field(nudgeField, false) != null;
}

export function nudges(): Extension {
  return [
    nudgeField,
    nudgeDecorations,
    keymap.of([
      {
        key: "Escape",
        run: (view) => {
          if (!hasNudge(view)) return false;
          view.dispatch({ effects: setNudge.of(null) });
          return true;
        },
      },
    ]),
  ];
}

// Mirror's reply as a list of questions: one per line, bullets, numbers and
// quotes taken off, at most three.
export function parseNudges(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^["“]|["”]$/g, "").trim())
    .filter((l) => l.length > 0 && /\?\s*$/.test(l))
    .slice(0, 3);
}
