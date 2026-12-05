import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { findQuote } from "../quote";

// Mirror's margin comments, as the editor sees them: the passage each one
// is about, highlighted, and kept on that passage while the writer edits
// around it. A passage that was never found, or has since been deleted,
// has no range (its comment says so in the margin). A comment with an
// empty quote is about the whole note and has no range either.

export interface Anchor {
  id: string;
  quote: string;
}

type Range = { from: number; to: number } | null;

interface CommentState {
  ranges: Map<string, Range>;
  active: string | null;
  decorations: DecorationSet;
}

// The comments the margin shows now; anchors already placed keep their
// (edited) range, new ones are looked up in the text.
export const setAnchors = StateEffect.define<Anchor[]>();
export const setActiveComment = StateEffect.define<string | null>();

function decorate(ranges: Map<string, Range>, active: string | null): DecorationSet {
  const marks = [];
  for (const [id, range] of ranges) {
    if (!range || range.from >= range.to) continue;
    marks.push(
      Decoration.mark({
        class: id === active ? "cm-comment cm-comment-active" : "cm-comment",
        attributes: { "data-comment": id },
      }).range(range.from, range.to)
    );
  }
  return Decoration.set(marks, true);
}

export const commentField = StateField.define<CommentState>({
  create: () => ({ ranges: new Map(), active: null, decorations: Decoration.none }),
  update(value, tr) {
    let { ranges, active } = value;
    let changed = false;
    if (tr.docChanged) {
      const mapped = new Map<string, Range>();
      for (const [id, range] of ranges) {
        if (!range) {
          mapped.set(id, null);
          continue;
        }
        const from = tr.changes.mapPos(range.from, 1);
        const to = tr.changes.mapPos(range.to, -1);
        mapped.set(id, from < to ? { from, to } : null);
      }
      ranges = mapped;
      changed = true;
    }
    for (const effect of tr.effects) {
      if (effect.is(setAnchors)) {
        const doc = tr.state.doc.toString();
        const next = new Map<string, Range>();
        for (const anchor of effect.value) {
          next.set(anchor.id, ranges.has(anchor.id) ? ranges.get(anchor.id)! : anchor.quote ? findQuote(doc, anchor.quote) : null);
        }
        ranges = next;
        if (active && !ranges.has(active)) active = null;
        changed = true;
      } else if (effect.is(setActiveComment)) {
        active = effect.value;
        changed = true;
      }
    }
    return changed ? { ranges, active, decorations: decorate(ranges, active) } : value;
  },
  provide: (field) => EditorView.decorations.from(field, (v) => v.decorations),
});

export function commentRange(state: EditorState, id: string): Range {
  return state.field(commentField, false)?.ranges.get(id) ?? null;
}

// Clicking highlighted text makes its comment the active one; the cursor
// still goes where the click put it.
export function comments(onActivate: (id: string) => void): Extension {
  return [
    commentField,
    EditorView.domEventHandlers({
      click(event) {
        const mark = (event.target as HTMLElement).closest?.("[data-comment]");
        if (mark instanceof HTMLElement && mark.dataset.comment) onActivate(mark.dataset.comment);
        return false;
      },
    }),
  ];
}
