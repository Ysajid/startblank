import { useLayoutEffect, useRef, useState } from "react";
import type { MirrorComment } from "../lib/comments";
import { shorten } from "../lib/comments";

const labelClass = "font-write-mono text-[10px] uppercase tracking-wide text-[var(--fg-muted)]";
const smallButton =
  "font-write-mono text-[10px] uppercase tracking-wide text-[var(--fg-muted)] hover:text-[var(--fg)]";
const GAP = 8;

function CommentCard({
  comment,
  lost,
  active,
  onActivate,
  onDismiss,
  onReply,
}: {
  comment: MirrorComment;
  lost: boolean;
  active: boolean;
  onActivate: () => void;
  onDismiss: () => void;
  onReply: () => void;
}) {
  return (
    <div
      onClick={onActivate}
      className={`flex cursor-default flex-col gap-1 border-l-2 bg-[var(--surface)] px-3 py-2 shadow-sm ${
        active ? "border-[var(--accent)]" : "border-[var(--rule)]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={labelClass}>
          {comment.kind === "question" ? "Question" : "Suggestion"}
          {comment.quote === "" ? " · whole note" : ""}
        </span>
        <button
          type="button"
          className={smallButton}
          title="Dismiss"
          aria-label="Dismiss this comment"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
        >
          ✕
        </button>
      </div>
      {lost ? (
        <p className="text-[11px] italic leading-snug text-[var(--fg-muted)]">
          No longer in the note: “{shorten(comment.quote, 60)}”
        </p>
      ) : null}
      <p className="text-[13px] leading-snug text-[var(--fg)]">{comment.text}</p>
      {comment.reason ? <p className="text-[12px] leading-snug text-[var(--fg-muted)]">{comment.reason}</p> : null}
      <button
        type="button"
        className={`${smallButton} self-start`}
        onClick={(e) => {
          e.stopPropagation();
          onReply();
        }}
      >
        Reply
      </button>
    </div>
  );
}

// Mirror's comments beside the note. `wide`: a column to the right of the
// text, each comment level with its passage and pushed down only as far as
// the one above needs. Otherwise there's no room for a column, and only the
// active comment shows, as a card at the bottom of the screen.
export function CommentMargin({
  comments,
  active,
  wide,
  layoutKey,
  anchorTop,
  onActivate,
  onDismiss,
  onReply,
}: {
  comments: MirrorComment[];
  active: string | null;
  wide: boolean;
  // Changes whenever the text or its layout did, to measure again.
  layoutKey: number;
  // Where a comment's passage starts, in px from the top of the editor;
  // null when the passage isn't in the note (or it's about the whole note).
  anchorTop: (id: string) => number | null;
  onActivate: (id: string | null) => void;
  onDismiss: (id: string) => void;
  onReply: (comment: MirrorComment) => void;
}) {
  const cards = useRef(new Map<string, HTMLDivElement>());
  const [placed, setPlaced] = useState<Record<string, { top: number; lost: boolean }>>({});

  useLayoutEffect(() => {
    if (!wide) return;
    const wanted = comments.map((c, order) => {
      const top = anchorTop(c.id);
      return { id: c.id, order, top: top ?? 0, lost: top === null && c.quote !== "" };
    });
    wanted.sort((a, b) => a.top - b.top || a.order - b.order);
    const next: Record<string, { top: number; lost: boolean }> = {};
    let floor = 0;
    for (const w of wanted) {
      const top = Math.max(w.top, floor);
      next[w.id] = { top, lost: w.lost };
      floor = top + (cards.current.get(w.id)?.offsetHeight ?? 80) + GAP;
    }
    setPlaced((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  });

  if (!wide) {
    const c = comments.find((c) => c.id === active);
    if (!c) return null;
    return (
      <div className="fixed inset-x-3 bottom-20 z-20 mx-auto max-w-md">
        <CommentCard
          comment={c}
          lost={c.quote !== "" && anchorTop(c.id) === null}
          active
          onActivate={() => onActivate(null)}
          onDismiss={() => onDismiss(c.id)}
          onReply={() => onReply(c)}
        />
      </div>
    );
  }

  return (
    <div className="absolute left-[calc(100%+32px)] top-0 w-[232px]" data-layout={layoutKey}>
      {comments.map((c) => (
        <div
          key={c.id}
          ref={(el) => {
            if (el) cards.current.set(c.id, el);
            else cards.current.delete(c.id);
          }}
          className="absolute inset-x-0 transition-[top] duration-150"
          style={{ top: placed[c.id]?.top ?? 0, visibility: placed[c.id] ? "visible" : "hidden" }}
        >
          <CommentCard
            comment={c}
            lost={placed[c.id]?.lost ?? false}
            active={c.id === active}
            onActivate={() => onActivate(c.id)}
            onDismiss={() => onDismiss(c.id)}
            onReply={() => onReply(c)}
          />
        </div>
      ))}
    </div>
  );
}
