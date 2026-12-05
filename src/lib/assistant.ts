import { supabase } from "./supabase";

// The in-app assistant (supabase/functions/assistant): a thinking partner
// that reads the vault, asks questions and suggests changes, and never
// writes. It runs on the user's own Anthropic API key, which the function
// stores encrypted; the app only ever sees its last four characters.

export interface Suggestion {
  quote: string;
  suggestion: string;
  reason: string;
}

// Token counts for one model call; a reply may make several.
export interface Usage {
  input: number; // uncached input
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
  };
}

// "12.3k" style, for the panel.
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 100_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export type AssistantEvent =
  | { type: "text"; text: string }
  | ({ type: "usage" } & Usage)
  | { type: "tool"; label: string }
  | ({ type: "suggestion" } & Suggestion)
  | { type: "question"; quote: string; question: string }
  | { type: "done"; messages: unknown[] }
  | { type: "error"; message: string };

export interface ChatTurn {
  text: string;
  // `base` is the version the assistant last saw in this chat, so only the
  // changes reach the model.
  note?: { path: string; body: string; base?: string };
  selection?: string;
  goal?: string;
  style?: string;
}

export interface SavedPrompt {
  id: string;
  name: string;
  prompt: string;
}

// One-click prompts. `needs` marks the ones that only make sense with a
// goal or a style chosen in the panel.
export interface BuiltInPrompt {
  name: string;
  prompt: string;
  needs?: "goal-or-style";
}

export const BUILT_IN_PROMPTS: BuiltInPrompt[] = [
  {
    name: "Ask me questions",
    prompt:
      "Ask me three to five probing, open-ended questions about this note that would push my thinking further. Don't answer them.",
  },
  {
    name: "What next?",
    prompt:
      "I'm not sure what to write next. Read where this note stands and where it stops, and ask me two or three open questions that would help me find the next thing to write: a thread left hanging, a claim that needs grounding, a turn the piece hasn't taken yet. Don't propose the content or write any of it for me.",
  },
  {
    name: "Challenge my argument",
    prompt:
      "Find the weakest points in my argument: unstated assumptions, missing evidence, the strongest objection a sceptical reader would raise. Put them to me as questions.",
  },
  {
    name: "What's unclear?",
    prompt:
      "Where would a reader stumble or lose the thread? Point at those passages with suggestions, and say what's unclear about each.",
  },
  {
    name: "Suggest changes",
    prompt: "Suggest changes that would move this note toward my goal and style. Describe each change; don't write it for me.",
    needs: "goal-or-style",
  },
  {
    name: "Connect to my notes",
    prompt:
      "Search my other notes for ones related to this. Tell me which and how they connect, then ask me a question or two about how the ideas relate.",
  },
];

// Ctrl+Space in the editor: a few short questions to keep writing from the
// cursor, shown in muted text in the note itself (src/lib/editor/nudges.ts).
export function nudgePrompt(beforeCursor: string): string {
  const tail = beforeCursor.slice(-600);
  return [
    tail.trim()
      ? `My cursor is right after this text in the note:\n<before-cursor>\n${tail}\n</before-cursor>`
      : "My cursor is at the start of the note.",
    "Ask me 2 or 3 short questions (under 12 words each) that would help me write the next sentence or paragraph from there.",
    "Reply with only the questions, one per line: no preamble, no numbering, no tools, no margin comments.",
  ].join("\n\n");
}

const functionUrl = () => `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/assistant`;

async function headers(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You're signed out.");
  return {
    Authorization: `Bearer ${token}`,
    apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    "Content-Type": "application/json",
  };
}

async function errorFrom(res: Response): Promise<Error> {
  const message = await res
    .json()
    .then((j) => (typeof j?.error === "string" ? j.error : null))
    .catch(() => null);
  return new Error(message ?? `Mirror isn't available (${res.status}).`);
}

const UNREACHABLE = "Couldn't reach Mirror. Is it deployed, and are you online?";

async function call(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(functionUrl(), { method: "POST", headers: await headers(), body: JSON.stringify(body), signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error(UNREACHABLE);
  }
  if (!res.ok) throw await errorFrom(res);
  return res;
}

// "…a1B2" when a key is saved, null when not.
export async function getKeyHint(): Promise<string | null> {
  const { data, error } = await supabase.from("assistant_keys").select("key_hint").maybeSingle();
  if (error) throw new Error(error.message);
  return data?.key_hint ?? null;
}

export async function saveKey(key: string): Promise<string> {
  const res = await call({ action: "set_key", key: key.trim() });
  return (await res.json()).hint;
}

export async function removeKey(): Promise<void> {
  await call({ action: "delete_key" });
}

export async function listPrompts(): Promise<SavedPrompt[]> {
  const { data, error } = await supabase
    .from("assistant_prompts")
    .select("id, name, prompt")
    .order("created_at");
  if (error) throw new Error(error.message);
  return data;
}

export async function addPrompt(name: string, prompt: string): Promise<SavedPrompt> {
  const { data, error } = await supabase
    .from("assistant_prompts")
    .insert({ name: name.trim(), prompt: prompt.trim() })
    .select("id, name, prompt")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updatePrompt(id: string, name: string, prompt: string): Promise<void> {
  const { error } = await supabase
    .from("assistant_prompts")
    .update({ name: name.trim(), prompt: prompt.trim() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deletePrompt(id: string): Promise<void> {
  const { error } = await supabase.from("assistant_prompts").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// Splits a server-sent-events stream into its JSON events. Exported for
// tests; `chunks` may break anywhere, even inside a UTF-8 character.
export async function* readEvents(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<AssistantEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = function* (block: string) {
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (data) yield JSON.parse(data) as AssistantEvent;
  };
  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      yield* parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield* parse(buffer);
}

async function* bodyChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

// Sends one message; events arrive through `onEvent` until the answer is
// done. `history` is the conversation so far, as returned in "done" events.
export async function chat(
  history: unknown[],
  turn: ChatTurn,
  onEvent: (e: AssistantEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  let res: Response;
  try {
    res = await call({ action: "chat", history, turn }, signal);
  } catch (e) {
    if (signal?.aborted) return;
    throw e;
  }
  if (!res.body) throw new Error(UNREACHABLE);
  try {
    for await (const event of readEvents(bodyChunks(res.body))) onEvent(event);
  } catch {
    if (signal?.aborted) return;
    throw new Error("The connection to Mirror dropped.");
  }
}
