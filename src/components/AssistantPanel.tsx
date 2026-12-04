import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import {
  addUsage,
  BUILT_IN_PROMPTS,
  chat,
  formatTokens,
  NO_USAGE,
  getKeyHint,
  listPrompts,
  type AssistantEvent,
  type SavedPrompt,
  type Suggestion,
  type Usage,
} from "../lib/assistant";
import type { WritingStyle } from "../lib/profile";
import { renderMarkdown } from "../lib/wikilinks";
import type { EditorControl } from "./NoteEditor";
import { BetaBadge } from "./BetaBadge";

const smallButton =
  "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-40";
const labelClass = "font-write-mono text-[10px] uppercase tracking-wide text-[var(--fg-muted)]";
const fieldClass =
  "w-full border border-[var(--rule)] bg-transparent px-2 py-1.5 text-[13px] text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none";
const chipClass =
  "rounded-sm border border-[var(--rule)] px-2 py-1 text-left text-[12px] text-[var(--fg)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40";

type Part = { type: "text"; text: string } | { type: "tool"; label: string } | ({ type: "suggestion" } & Suggestion);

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
  if (e.type === "suggestion") {
    const { type: _t, ...s } = e;
    return [...parts, { type: "suggestion", ...s }];
  }
  return parts;
}

function SuggestionCard({ s, onShow }: { s: Suggestion; onShow: (quote: string) => boolean }) {
  const [missing, setMissing] = useState(false);
  return (
    <div className="flex flex-col gap-1.5 border-l-2 border-[var(--accent)] bg-[var(--bg)] px-3 py-2">
      {s.quote ? (
        <button
          type="button"
          onClick={() => setMissing(!onShow(s.quote))}
          title="Select this passage in the note"
          className="text-left text-[12px] italic leading-snug text-[var(--fg-muted)] hover:text-[var(--accent)]"
        >
          “{s.quote.length > 160 ? `${s.quote.slice(0, 160)}…` : s.quote}”
        </button>
      ) : (
        <span className={labelClass}>Whole note</span>
      )}
      <p className="text-[13px] leading-snug text-[var(--fg)]">{s.suggestion}</p>
      {s.reason ? <p className="text-[12px] leading-snug text-[var(--fg-muted)]">{s.reason}</p> : null}
      {missing ? <p className="text-[11px] text-[var(--fg-muted)]">That passage isn't in the note any more.</p> : null}
    </div>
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
  editor,
  onOpenNote,
  onOpenProfile,
  onClose,
  convos,
  setConvos,
}: {
  path: string;
  getBody: () => string;
  paths: string[];
  styles: WritingStyle[];
  editor: MutableRefObject<EditorControl | null>;
  onOpenNote: (target: string) => void;
  onOpenProfile: () => void;
  onClose: () => void;
  // Kept by the workspace, so chats survive a visit to the Profile page.
  convos: Record<string, Conversation>;
  setConvos: Dispatch<SetStateAction<Record<string, Conversation>>>;
}) {
  const [keyHint, setKeyHint] = useState<string | null | undefined>(undefined);
  const [saved, setSaved] = useState<SavedPrompt[]>([]);
  const [style, setStyle] = useState("");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const convo = convos[path] ?? empty();
  const update = (p: string, fn: (c: Conversation) => Conversation) =>
    setConvos((all) => ({ ...all, [p]: fn(all[p] ?? empty()) }));

  useEffect(() => {
    getKeyHint().then(setKeyHint, () => setKeyHint(null));
    listPrompts().then(setSaved, () => setSaved([]));
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  // A chosen style that was deleted from the profile.
  useEffect(() => {
    if (style && !styles.some((s) => s.name === style)) setStyle("");
  }, [styles, style]);

  const itemCount = convo.items.length;
  const lastItem = convo.items[convo.items.length - 1];
  const lastParts = lastItem?.role === "assistant" ? lastItem.parts.length : 0;
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [itemCount, lastParts, path]);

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

  return (
    <aside className="fixed inset-y-0 right-0 z-10 flex w-[min(360px,100%)] flex-col border-l border-[var(--rule)] bg-[var(--surface)] lg:static lg:z-auto lg:w-80 lg:shrink-0">
      <div className="flex items-center justify-between border-b border-[var(--rule)] px-4 py-3">
        <span className="flex items-center gap-2 font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)]">
          Assistant <BetaBadge />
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

      {keyHint === undefined ? null : keyHint === null ? (
        <div className="flex flex-col items-start gap-3 p-4">
          <p className="text-[13px] leading-relaxed text-[var(--fg)]">
            The assistant asks questions and suggests changes. It never writes for you. It runs on your own Anthropic API key.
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
              <select value={style} onChange={(e) => setStyle(e.target.value)} className={fieldClass}>
                <option value="">None</option>
                {styles.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
              {styles.length === 0 ? (
                <span className="text-[11px] text-[var(--fg-muted)]">Add writing styles on your Profile page.</span>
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
                      <SuggestionCard key={j} s={part} onShow={(q) => editor.current?.reveal(q) ?? false} />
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
                aria-label="Message the assistant"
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
              Uses your Anthropic key ({keyHint}).
              {convo.usage && convo.usage.input + convo.usage.cacheRead + convo.usage.cacheWrite > 0 ? (
                <span
                  title={`This chat so far: ${convo.usage.input.toLocaleString()} new input, ${convo.usage.cacheWrite.toLocaleString()} written to cache, ${convo.usage.cacheRead.toLocaleString()} read from cache (billed at a tenth), ${convo.usage.output.toLocaleString()} output tokens.`}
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
