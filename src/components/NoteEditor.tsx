import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { linksChanged, livePreview } from "../lib/editor/livePreview";
import { provenance, provenanceField, readProvenance } from "../lib/editor/provenance";
import type { PasteRange } from "../lib/provenance";
import type { Note } from "../lib/vaultSync";
import { resolveLink } from "../lib/wikilinks";
import { findQuote } from "../lib/quote";
import { commentRange, comments as commentMarks, setActiveComment, setAnchors } from "../lib/editor/comments";
import { nudges, setNudge, type Nudge } from "../lib/editor/nudges";
import { linkCompletion } from "../lib/editor/linkComplete";
import type { MirrorComment } from "../lib/comments";
import { CommentMargin } from "./CommentMargin";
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

// Attributes that writing-assistant extensions read as "leave this field
// alone": Grammarly and LanguageTool. Used in Blank mode.
const NO_ASSISTANTS = EditorView.contentAttributes.of({
  "data-gramm": "false",
  "data-gramm_editor": "false",
  "data-enable-grammarly": "false",
  "data-lt-active": "false",
});

// What the rest of the workspace can ask of an open editor.
export interface EditorControl {
  // Puts the cursor at `pos` and scrolls it to the top (the table of contents).
  jumpTo: (pos: number) => void;
  // The selected text, or "" (what the assistant should look at).
  selection: () => string;
  // Selects the first occurrence of `text` and scrolls to it (an assistant
  // suggestion's passage). False if it isn't in the note any more.
  reveal: (text: string) => boolean;
  // Selects a margin comment's passage and scrolls to it. False if the
  // passage isn't in the note any more.
  selectComment: (id: string) => boolean;
  // The cursor, the text before it and the whole text (what Ctrl+Space
  // asks about).
  cursor: () => { pos: number; before: string; body: string };
  // Shows, updates or clears the questions under the cursor's line.
  nudge: (nudge: Nudge | null) => void;
  // Puts the keyboard back in the text, keeping the cursor where it was.
  focus: () => void;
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
  comments = [],
  activeComment = null,
  wideMargin = false,
  onActivateComment,
  onDismissComment,
  onReplyComment,
  quiet = false,
  topInset,
}: {
  note: Note;
  font: FontName;
  showPasted: boolean;
  paths: string[];
  controlRef?: MutableRefObject<EditorControl | null>;
  onFollowLink: (target: string) => void;
  onChange: (body: string, stats: WritingStats, pasteRanges: PasteRange[]) => void;
  // Mirror's comments on this note, shown in the margin.
  comments?: MirrorComment[];
  activeComment?: string | null;
  // Room for a column of comments to the right of the text.
  wideMargin?: boolean;
  onActivateComment?: (id: string | null) => void;
  onDismissComment?: (id: string) => void;
  onReplyComment?: (comment: MirrorComment) => void;
  // Blank mode: ask writing-assistant extensions to keep off the text.
  quiet?: boolean;
  // Height of what covers the top of the scrolling area (the stuck title),
  // so the cursor and jumps to headings stay clear of it.
  topInset?: () => number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // Bumped (once a frame at most) when the text or its layout changes, so
  // the margin lines its comments up again.
  const [layoutKey, setLayoutKey] = useState(0);
  const frame = useRef(0);
  const relayout = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      setLayoutKey((k) => k + 1);
    });
  }, []);
  const viewRef = useRef<EditorView | null>(null);
  const quietCompartment = useRef(new Compartment());
  // The editor is built once; these always point at the latest props.
  const latest = useRef({ paths, onFollowLink, onChange, onActivateComment, topInset });
  latest.current = { paths, onFollowLink, onChange, onActivateComment, topInset };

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
          commentMarks((id) => latest.current.onActivateComment?.(id)),
          nudges(),
          linkCompletion(() => latest.current.paths),
          EditorView.scrollMargins.of(() => ({ top: latest.current.topInset?.() ?? 0 })),
          quietCompartment.current.of(quiet ? NO_ASSISTANTS : []),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.geometryChanged || update.heightChanged) relayout();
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
        selectComment(id) {
          const range = commentRange(view.state, id);
          if (!range) return false;
          view.dispatch({
            selection: { anchor: range.from, head: range.to },
            effects: EditorView.scrollIntoView(range.from, { y: "center" }),
          });
          return true;
        },
        cursor() {
          const pos = view.state.selection.main.head;
          return { pos, before: view.state.sliceDoc(Math.max(0, pos - 1500), pos), body: view.state.doc.toString() };
        },
        nudge(nudge) {
          view.dispatch({ effects: setNudge.of(nudge) });
        },
        focus() {
          view.focus();
          view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "center" }) });
        },
      };
    }
    window.addEventListener("resize", relayout);
    return () => {
      window.removeEventListener("resize", relayout);
      cancelAnimationFrame(frame.current);
      if (controlRef) controlRef.current = null;
      viewRef.current = null;
      view.destroy();
    };
    // Only on mount: afterwards the editor is the source of truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: quietCompartment.current.reconfigure(quiet ? NO_ASSISTANTS : []) });
  }, [quiet]);

  // Notes renamed, added or deleted: redraw which links lead somewhere.
  // (Keyed on the paths themselves; the array is new on every keystroke.)
  const pathKey = paths.join("\n");
  useEffect(() => {
    viewRef.current?.dispatch({ effects: linksChanged.of(null) });
  }, [pathKey]);

  // Mirror's comments: which passages to mark, and which one is active.
  const anchorKey = comments.map((c) => `${c.id}\u0000${c.quote}`).join("\n");
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setAnchors.of(comments.map((c) => ({ id: c.id, quote: c.quote }))) });
    relayout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorKey]);
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setActiveComment.of(activeComment) });
  }, [activeComment]);

  const anchorTop = (id: string): number | null => {
    const view = viewRef.current;
    const wrap = wrapRef.current;
    if (!view || !wrap) return null;
    const range = commentRange(view.state, id);
    if (!range) return null;
    const top = view.coordsAtPos(range.from)?.top ?? view.documentTop + view.lineBlockAt(range.from).top;
    return top - wrap.getBoundingClientRect().top;
  };

  return (
    <div ref={wrapRef} className="relative">
      <div ref={hostRef} className={`${FONT_CLASS[font]} note-editor${showPasted ? "" : " hide-pasted"}`} />
      {comments.length > 0 ? (
        <CommentMargin
          comments={comments}
          active={activeComment}
          wide={wideMargin}
          layoutKey={layoutKey}
          anchorTop={anchorTop}
          onActivate={(id) => onActivateComment?.(id)}
          onDismiss={(id) => onDismissComment?.(id)}
          onReply={(c) => onReplyComment?.(c)}
        />
      ) : null}
    </div>
  );
}
