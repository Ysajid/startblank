import { useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import {
  addUsage,
  BUILT_IN_PROMPTS,
  chat,
  formatTokens,
  NO_USAGE,
  getActiveKey,
  providerById,
  listPrompts,
  type AssistantEvent,
  type SavedPrompt,
  type SavedKey,
  type Usage,
} from "../lib/assistant";
import { defaultStylesBesides, type WritingStyle } from "../lib/profile";
import { rolePrompts } from "../../supabase/functions/assistant/styles";
import { renderMarkdown } from "../lib/wikilinks";
import { commentId, shorten, type MirrorComment } from "../lib/comments";
import type { EditorControl } from "./NoteEditor";
import { BetaBadge } from "./BetaBadge";
import { MirrorLogo } from "./MirrorLogo";

const smallButton =
  "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-40";
const labelClass = "font-write-mono text-[10px] uppercase tracking-wide text-[var(--fg-muted)]";
const fieldClass =
  "w-full border border-[var(--rule)] bg-transparent px-2 py-1.5 text-[13px] text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none";
// The note's role prompts stand apart from the general ones.
const roleChipClass =
  "rounded-sm border border-[var(--accent)] px-2 py-1 text-left text-[12px] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-40";
const chipClass =
  "rounded-sm border border-[var(--rule)] px-2 py-1 text-left text-[12px] text-[var(--fg)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40";

// A suggestion or question goes to the note's margin; the chat keeps a
// one-line pointer to it.
type Part =
  | { type: "text"; text: string }
  | { type: "tool"; label: string }
  | { type: "comment"; id: string; kind: MirrorComment["kind"]; quote: string; text: string };

type Item =
  | { role: "user"; text: string; scoped: boolean }
  | { role: "assistant"; parts: Part[]; error?: string; pending: boolean };

export interface Conversation {
  history: unknown[];
  items: Item[];
  // The note text the assistant last saw, so it's only sent again when it
  // changed.
  sentBody: string | null;
  goal: string;
  // Tokens spent on this chat so far, stopped replies included.
  usage: Usage;
}

const empty = (): Conversation => ({ history: [], items: [], sentBody: null, goal: "", usage: NO_USAGE });

function addEvent(parts: Part[], e: AssistantEvent): Part[] {
  if (e.type === "text") {
    const last = parts[parts.length - 1];
    return last?.type === "text" ? [...parts.slice(0, -1), { type: "text", text: last.text + e.text }] : [...parts, { type: "text", text: e.text }];
  }
  if (e.type === "tool") return [...parts, { type: "tool", label: e.label }];
  return parts;
}

function CommentLink({ part, onShow }: { part: Extract<Part, { type: "comment" }>; onShow: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onShow(part.id)}
      title={part.text}
      className="flex flex-col gap-0.5 border-l-2 border-[var(--rule)] px-2 py-1 text-left hover:border-[var(--accent)]"
    >
      <span className={labelClass}>
        {part.kind === "question" ? "Question" : "Suggestion"} in the margin
        {part.quote ? "" : " · whole note"}
      </span>
      <span className="text-[12px] leading-snug text-[var(--fg-muted)]">{shorten(part.text)}</span>
    </button>
  );
}

// The assistant beside a note: ask about the note or the vault, get
// questions to think with, or suggestions aimed at a goal or style. It
// never writes; every change stays the writer's to make.
export function AssistantPanel({
  path,
  getBody,
  paths,
  styles,
  style: savedStyle,
  onStyle,
  editor,
  onOpenNote,
  onOpenProfile,
  onClose,
  convos,
  setConvos,
  onComment,
  onShowComment,
  draft,
}: {
  path: string;
  getBody: () => string;
  paths: string[];
  styles: WritingStyle[];
  // The note's saved style ("" for none), and a change to it.
  style: string;
  onStyle: (style: string) => void;
  editor: MutableRefObject<EditorControl | null>;
  onOpenNote: (target: string) => void;
  onOpenProfile: () => void;
  onClose: () => void;
  // Kept by the workspace, so chats survive a visit to the Profile page.
  convos: Record<string, Conversation>;
  setConvos: Dispatch<SetStateAction<Record<string, Conversation>>>;
  // Mirror's suggestions and questions, for the note's margin.
  onComment: (path: string, comment: MirrorComment) => void;
  onShowComment: (id: string) => void;
  // Text to start the message box with (replying to a margin comment).
  draft?: { id: number; text: string } | null;
}) {
  const [activeKey, setActiveKey] = useState<SavedKey | null | undefined>(undefined);
  const [saved, setSaved] = useState<SavedPrompt[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const convo = convos[path] ?? empty();
  const update = (p: string, fn: (c: Conversation) => Conversation) =>
    setConvos((all) => ({ ...all, [p]: fn(all[p] ?? empty()) }));

  useEffect(() => {
    getActiveKey().then(setActiveKey, () => setActiveKey(null));
    listPrompts().then(setSaved, () => setSaved([]));
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  const defaults = useMemo(() => defaultStylesBesides(styles), [styles]);

  // A saved style that's since been deleted from the profile reads as none
  // (and comes back if a style by that name is added again).
  const style =
    savedStyle && (styles.some((s) => s.name === savedStyle) || defaults.some((s) => s.name === savedStyle))
      ? savedStyle
      : "";

  const itemCount = convo.items.length;
  const lastItem = convo.items[convo.items.length - 1];
  const lastParts = lastItem?.role === "assistant" ? lastItem.parts.length : 0;
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [itemCount, lastParts, path]);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!draft) return;
    setInput(draft.text);
    requestAnimationFrame(() => {
      const box = inputRef.current;
      if (!box) return;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    });
  }, [draft?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(text: string, label = text) {
    if (busy || !text.trim()) return;
    const p = path;
    const body = getBody();
    const selection = editor.current?.selection().trim() ?? "";
    const c = convos[p] ?? empty();
    const turn = {
      text,
      note: body !== c.sentBody ? { path: p, body, base: c.sentBody ?? undefined } : undefined,
      selection: selection || undefined,
      goal: c.goal.trim() || undefined,
      style: style || undefined,
    };

    update(p, (c) => ({
      ...c,
      items: [
        ...c.items,
        { role: "user", text: label, scoped: !!selection },
        { role: "assistant", parts: [], pending: true },
      ],
    }));
    setInput("");
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;

    const patchLast = (fn: (item: Extract<Item, { role: "assistant" }>) => Item) =>
      update(p, (c) => {
        const last = c.items[c.items.length - 1];
        return last?.role === "assistant" ? { ...c, items: [...c.items.slice(0, -1), fn(last)] } : c;
      });

    let finished = false;
    try {
      await chat(
        c.history,
        turn,
        (e) => {
          if (e.type === "done") {
            finished = true;
            update(p, (c) => ({ ...c, history: [...c.history, ...e.messages], sentBody: body }));
          } else if (e.type === "usage") {
            const { type: _t, ...u } = e;
            update(p, (c) => ({ ...c, usage: addUsage(c.usage ?? NO_USAGE, u) }));
          } else if (e.type === "error") {
            patchLast((item) => ({ ...item, error: e.message }));
          } else if (e.type === "suggestion" || e.type === "question") {
            const comment: MirrorComment =
              e.type === "suggestion"
                ? { id: commentId(), kind: "suggestion", quote: e.quote, text: e.suggestion, reason: e.reason || undefined }
                : { id: commentId(), kind: "question", quote: e.quote, text: e.question };
            onComment(p, comment);
            patchLast((item) => ({
              ...item,
              parts: [...item.parts, { type: "comment", id: comment.id, kind: comment.kind, quote: comment.quote, text: comment.text }],
            }));
          } else {
            patchLast((item) => ({ ...item, parts: addEvent(item.parts, e) }));
          }
        },
        controller.signal
      );
    } catch (e) {
      patchLast((item) => ({ ...item, error: e instanceof Error ? e.message : "Something went wrong." }));
    } finally {
      // An answer that didn't finish isn't kept in the history the model
      // sees, so the next message starts from the last complete one.
      if (!finished && controller.signal.aborted) patchLast((item) => ({ ...item, error: "Stopped." }));
      patchLast((item) => ({ ...item, pending: false }));
      if (abort.current === controller) abort.current = null;
      setBusy(false);
    }
  }

  const hasAim = convo.goal.trim() !== "" || style !== "";
  // Prompts for the role the note is written in (its style).
  const forRole = rolePrompts(style);

  return (
    <aside className="fixed inset-y-0 right-0 z-10 flex w-[min(360px,100%)] flex-col border-l border-[var(--rule)] bg-[var(--surface)] lg:static lg:z-auto lg:w-80 lg:shrink-0">
      <div className="flex items-center justify-between border-b border-[var(--rule)] px-4 py-3">
        <span className="flex items-center gap-2 font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)]">
          <MirrorLogo className="h-4 w-4 text-[var(--fg)]" /> Mirror <BetaBadge />
        </span>
        <div className="flex items-center gap-4">
          {convo.items.length > 0 ? (
            <button
              type="button"
              className={smallButton}
              disabled={busy}
              onClick={() => update(path, (c) => ({ ...empty(), goal: c.goal }))}
            >
              New chat
            </button>
          ) : null}
          <button type="button" className={smallButton} onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {activeKey === undefined ? null : activeKey === null ? (
        <div className="flex flex-col items-start gap-3 p-4">
          <p className="text-[13px] leading-relaxed text-[var(--fg)]">
            Mirror reflects your writing back: it asks questions and suggests changes, and never writes for you. It runs on your own API key for an AI platform: Anthropic, OpenAI, Google Gemini, OpenRouter, OpenCode Zen or another.
          </p>
          <button type="button" className={smallButton} onClick={onOpenProfile}>
            Add your key on Profile →
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2 border-b border-[var(--rule)] p-4">
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Goal of this note</span>
              <input
                value={convo.goal}
                onChange={(e) => update(path, (c) => ({ ...c, goal: e.target.value }))}
                placeholder="e.g. persuade a sceptical reader"
                maxLength={300}
                className={fieldClass}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelClass}>Style</span>
              <select value={style} onChange={(e) => onStyle(e.target.value)} className={fieldClass}>
                <option value="">None</option>
                {styles.length > 0 ? (
                  <optgroup label="Yours">
                    {styles.map((s) => (
                      <option key={s.name} value={s.name} title={s.description}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {defaults.length > 0 ? (
                  <optgroup label="Built in">
                    {defaults.map((s) => (
                      <option key={s.name} value={s.name} title={s.description}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
              {styles.length === 0 ? (
                <span className="text-[11px] text-[var(--fg-muted)]">Add your own styles on your Profile page.</span>
              ) : null}
            </label>
          </div>

          <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
            {convo.items.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-[var(--fg-muted)]">
                Ask about this note or your other notes, or pick a prompt below. Select a passage first to ask about just that.
              </p>
            ) : null}
            {convo.items.map((item, i) =>
              item.role === "user" ? (
                <div key={i} className="self-end max-w-[90%] rounded-sm bg-[var(--bg)] px-3 py-2 text-[13px] text-[var(--fg)]">
                  {item.text}
                  {item.scoped ? <span className="ml-2 text-[11px] text-[var(--fg-muted)]">· selection</span> : null}
                </div>
              ) : (
                <div key={i} className="flex flex-col gap-2">
                  {item.parts.map((part, j) =>
                    part.type === "text" ? (
                      <div
                        key={j}
                        className="note-preview assistant-text text-[13px]"
                        onClick={(event) => {
                          const link = (event.target as HTMLElement).closest("a");
                          if (!link) return;
                          event.preventDefault();
                          if (link.dataset.target) onOpenNote(link.dataset.target);
                          else if (link.href) window.open(link.href, "_blank", "noopener,noreferrer");
                        }}
                        dangerouslySetInnerHTML={{ __html: renderMarkdown(part.text, paths) }}
                      />
                    ) : part.type === "tool" ? (
                      <span key={j} className={labelClass}>
                        {part.label}…
                      </span>
                    ) : (
                      <CommentLink key={j} part={part} onShow={onShowComment} />
                    )
                  )}
                  {item.pending && !item.parts.some((p) => p.type === "text") ? (
                    <span className={labelClass}>Thinking…</span>
                  ) : null}
                  {item.error ? <p className="text-[12px] text-[var(--accent)]">{item.error}</p> : null}
                </div>
              )
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-[var(--rule)] p-4">
            {forRole.length > 0 ? (
              <div className="flex flex-col gap-1.5" role="group" aria-label={`Prompts for ${style}`}>
                <span className={labelClass}>For the {style.toLowerCase()}</span>
                <div className="flex flex-wrap gap-1.5">
                  {forRole.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      className={roleChipClass}
                      disabled={busy}
                      title={p.prompt}
                      onClick={() => send(p.prompt, p.name)}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {BUILT_IN_PROMPTS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  className={chipClass}
                  disabled={busy || (p.needs === "goal-or-style" && !hasAim)}
                  title={p.needs === "goal-or-style" && !hasAim ? "Set a goal or a style first" : p.prompt}
                  onClick={() => send(p.prompt, p.name)}
                >
                  {p.name}
                </button>
              ))}
              {saved.map((p) => (
                <button key={p.id} type="button" className={chipClass} disabled={busy} title={p.prompt} onClick={() => send(p.prompt, p.name)}>
                  {p.name}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={2}
                placeholder="Ask about this note…"
                aria-label="Message Mirror"
                className={`${fieldClass} resize-none`}
              />
              {busy ? (
                <button type="button" className={smallButton} onClick={() => abort.current?.abort()}>
                  Stop
                </button>
              ) : (
                <button type="button" className={smallButton} disabled={!input.trim()} onClick={() => send(input)}>
                  Send
                </button>
              )}
            </div>
            <span className="text-[10px] text-[var(--fg-muted)]">
              Uses your {providerById(activeKey.provider)?.name} key ({activeKey.hint}){activeKey.model ? ` with ${activeKey.model}` : ""}.
              {convo.usage && convo.usage.input + convo.usage.cacheRead + convo.usage.cacheWrite > 0 ? (
                <span
                  title={`This chat so far: ${convo.usage.input.toLocaleString()} new input, ${convo.usage.cacheWrite.toLocaleString()} written to cache, ${convo.usage.cacheRead.toLocaleString()} read from cache (billed at a discount), ${convo.usage.output.toLocaleString()} output tokens.`}
                >
                  {" "}
                  This chat: {formatTokens(convo.usage.input + convo.usage.cacheWrite + convo.usage.cacheRead)} in (
                  {formatTokens(convo.usage.cacheRead)} cached) · {formatTokens(convo.usage.output)} out.
                </span>
              ) : null}
            </span>
          </div>
        </>
      )}
    </aside>
  );
}
