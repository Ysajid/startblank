import { useEffect, useRef, type MutableRefObject } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { linksChanged, livePreview } from "../lib/editor/livePreview";
import { provenance, provenanceField, readProvenance } from "../lib/editor/provenance";
import type { PasteRange } from "../lib/provenance";
import type { Note } from "../lib/vaultSync";
import { resolveLink } from "../lib/wikilinks";
import { findQuote } from "../lib/quote";
import { FONT_CLASS } from "../fonts";
import type { FontName, WritingStats } from "../types";

const markdownStyle = HighlightStyle.define([
  { tag: t.heading, fontWeight: "600" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.monospace, class: "cm-mono" },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta, t.url, t.labelName], color: "var(--fg-muted)" },
  { tag: t.quote, color: "var(--fg-muted)" },
]);

// What the rest of the workspace can ask of an open editor.
export interface EditorControl {
  // Puts the cursor at `pos` and scrolls it to the top (the table of contents).
  jumpTo: (pos: number) => void;
  // The selected text, or "" (what the assistant should look at).
  selection: () => string;
  // Selects the first occurrence of `text` and scrolls to it (an assistant
  // suggestion's passage). False if it isn't in the note any more.
  reveal: (text: string) => boolean;
}

// The writing surface for one note: a live-preview Markdown editor that
// owns the note's hand-writing record while open. Mount it with a `key` per
// note (and per server version) so switching notes starts from that note's
// own record.
export function NoteEditor({
  note,
  font,
  showPasted,
  paths,
  controlRef,
  onFollowLink,
  onChange,
}: {
  note: Note;
  font: FontName;
  showPasted: boolean;
  paths: string[];
  controlRef?: MutableRefObject<EditorControl | null>;
  onFollowLink: (target: string) => void;
  onChange: (body: string, stats: WritingStats, pasteRanges: PasteRange[]) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // The editor is built once; these always point at the latest props.
  const latest = useRef({ paths, onFollowLink, onChange });
  latest.current = { paths, onFollowLink, onChange };

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: note.body,
        extensions: [
          provenance(note.body, note.stats, note.pasteRanges),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          // The language and its list/quote keys only: markdown() would also
          // load HTML, CSS and JavaScript support, doubling the app's size.
          markdownLanguage,
          Prec.high(keymap.of(markdownKeymap)),
          syntaxHighlighting(markdownStyle),
          livePreview({
            exists: (target) => resolveLink(target, latest.current.paths) !== null,
            follow: (target) => latest.current.onFollowLink(target),
          }),
          EditorView.lineWrapping,
          placeholder("Start writing. Link other notes with [[double brackets]]."),
          EditorView.contentAttributes.of({ spellcheck: "true", autocapitalize: "sentences", "aria-label": "Note" }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            const { stats, pasteRanges } = readProvenance(update.state.field(provenanceField));
            latest.current.onChange(update.state.doc.toString(), stats, pasteRanges);
          }),
        ],
      }),
    });
    viewRef.current = view;
    view.focus();
    if (controlRef) {
      controlRef.current = {
        jumpTo(pos) {
          const at = Math.min(pos, view.state.doc.length);
          view.dispatch({
            selection: { anchor: at },
            effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 32 }),
          });
          view.focus();
        },
        selection() {
          const { from, to } = view.state.selection.main;
          return view.state.sliceDoc(from, to);
        },
        reveal(text) {
          const at = findQuote(view.state.doc.toString(), text);
          if (!at) return false;
          view.dispatch({
            selection: { anchor: at.from, head: at.to },
            effects: EditorView.scrollIntoView(at.from, { y: "center" }),
          });
          view.focus();
          return true;
        },
      };
    }
    return () => {
      if (controlRef) controlRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
    // Only on mount: afterwards the editor is the source of truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Notes renamed, added or deleted: redraw which links lead somewhere.
  // (Keyed on the paths themselves; the array is new on every keystroke.)
  const pathKey = paths.join("\n");
  useEffect(() => {
    viewRef.current?.dispatch({ effects: linksChanged.of(null) });
  }, [pathKey]);

  return <div ref={hostRef} className={`${FONT_CLASS[font]} note-editor${showPasted ? "" : " hide-pasted"}`} />;
}
