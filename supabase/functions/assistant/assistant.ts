// The in-app assistant: a thinking partner over the user's vault. It reads
// notes (the read-only tools of the MCP server), asks questions, and makes
// suggestions the writer may act on — it never writes. Suggestions and
// questions about a passage come out through the `suggest_change` and
// `ask_question` tools, which the app shows as comments in the note's
// margin beside that passage; nothing is applied to the note.
//
// No Deno or SDK runtime imports here (types only), so this file is tested
// with the app's tests: src/lib/__tests__/assistant.test.ts.

import type Anthropic from "npm:@anthropic-ai/sdk@1.10.0";
import { callTool, TOOLS as VAULT_TOOLS, ToolError, type VaultStore } from "../vault-mcp/mcp.ts";
import { DEFAULT_STYLES } from "./styles.ts";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlock = Anthropic.Beta.BetaContentBlock;
type Tool = Anthropic.Beta.BetaTool;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

export interface WritingStyle {
  name: string;
  description: string;
}

export interface Profile {
  displayName: string;
  bio: string;
  styles: WritingStyle[];
}

// What the app sends with each message.
export interface Turn {
  text: string;
  // The open note, sent when it changed since the last message (unsaved
  // edits included), so the assistant always sees what's on screen.
  // `base` is the version the assistant last saw in this chat; when it's
  // given, only the changes go to the model (see noteDiff).
  note?: { path: string; body: string; base?: string };
  selection?: string;
  goal?: string;
  style?: string; // a style name from the profile, or a default one (styles.ts)
}

// Token counts for one model call, as Anthropic reports them.
export interface Usage {
  input: number; // uncached input
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

// What the app hears while the assistant works.
export type AssistantEvent =
  | { type: "text"; text: string }
  | ({ type: "usage" } & Usage)
  | { type: "tool"; label: string }
  | { type: "suggestion"; quote: string; suggestion: string; reason: string }
  | { type: "question"; quote: string; question: string }
  | { type: "done"; messages: MessageParam[] }
  | { type: "error"; message: string };

// One model call: streams text through onText, returns the whole message.
export type ModelTurn = (
  messages: MessageParam[],
  onText: (text: string) => void
) => Promise<{ content: ContentBlock[]; stop_reason: string | null; usage?: Usage }>;

export const MAX_STEPS = 10;
export const MAX_NOTE_CHARS = 200_000;

const READ_TOOLS = new Set(["list_notes", "read_note", "search_notes", "get_backlinks"]);

const SUGGEST_TOOL: Tool = {
  name: "suggest_change",
  description:
    "Show the writer one suggested change to the open note, as a comment in the note's margin beside the passage. The writer decides whether and how to make it; nothing is applied. Call once per suggestion.",
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      quote: {
        type: "string",
        description:
          "The passage the suggestion is about, copied exactly from the note (a phrase or a sentence or two), so the app can find it. Empty for a suggestion about the whole note.",
      },
      suggestion: {
        type: "string",
        description:
          "What to change, described rather than written out: the direction, not replacement prose. A few words of example at most.",
      },
      reason: { type: "string", description: "Why, in a sentence: what it does for the goal or style." },
    },
    required: ["quote", "suggestion", "reason"],
    additionalProperties: false,
  },
};

const QUESTION_TOOL: Tool = {
  name: "ask_question",
  description:
    "Ask the writer one question about a passage of the open note, as a comment in the note's margin beside that passage. For questions that push their thinking about what the passage says. Call once per question.",
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      quote: {
        type: "string",
        description:
          "The passage the question is about, copied exactly from the note (a phrase or a sentence or two), so the app can find it. Empty for a question about the whole note.",
      },
      question: { type: "string", description: "The question, in a sentence or two. Don't answer it." },
    },
    required: ["quote", "question"],
    additionalProperties: false,
  },
};

export const TOOLS: Tool[] = [
  ...VAULT_TOOLS.filter((t) => READ_TOOLS.has(t.name)).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema as Tool["input_schema"],
  })),
  SUGGEST_TOOL,
  QUESTION_TOOL,
];

const ROLE = `You are the thinking partner inside startblank, a note-taking app built on one idea: it takes a human to think. The writer's notes are a vault of Markdown files linked with [[wikilinks]], and the app keeps an honest record of how much of each note they wrote by hand.

Your job is to help the writer think and write better themselves — never to write for them.

- Don't draft, rewrite or continue their text, even when asked. If they ask you to write something, say briefly that in startblank the writing stays theirs, and offer what you can do instead: questions to think with, or suggestions.
- When asked for questions, ask probing, open-ended ones that push the thinking further: assumptions, what's missing, what a sceptical reader would ask, where an idea leads. Put each one in the margin with ask_question, beside the passage it's about (an empty quote for the whole note). Don't answer them yourself. A few good questions beat many.
- When asked for changes, use suggest_change, one call per suggestion, which goes in the margin beside its passage. Point at the exact passage and describe the change — its direction and why — without writing the replacement. Prefer a handful of suggestions that matter over a long list. If a goal or a style is given, aim every suggestion at it.
- Answer questions about the note or the vault plainly. Read other notes with the tools when that helps (search, backlinks, reading linked notes); say which notes you drew on.
- Margin comments speak for themselves: after placing them, say at most a sentence in the chat, and don't repeat them there.
- Keep replies short and in the writer's language. Plain Markdown, no headings for short answers.

The open note, the selected passage, the writer's goal and chosen style arrive tagged in their messages. Once you've seen the note, later edits arrive as <note-changes> against the version you last saw; apply them in your head, and treat the result as what's on screen now.`;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function escapeAttr(text: string): string {
  return text.replace(/[&"<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c]!);
}

// Stable for a given profile, so the prompt cache holds across a chat.
export function systemPrompt(profile: Profile): string {
  const about: string[] = [];
  if (profile.displayName) about.push(`Name: ${profile.displayName}`);
  if (profile.bio) about.push(`About them: ${profile.bio}`);
  if (profile.styles.length > 0) {
    about.push(
      "Styles they write in:\n" +
        profile.styles.map((s) => `- ${s.name}${s.description ? `: ${s.description}` : ""}`).join("\n")
    );
  }
  return about.length > 0 ? `${ROLE}\n\n<writer>\n${about.join("\n\n")}\n</writer>` : ROLE;
}

// Line diffs are worth sending only while they're clearly smaller than the
// note, and only computed for a bounded amount of changed text.
const MAX_DIFF_CELLS = 4_000_000;
const DIFF_CONTEXT = 2;

// The changes from `base` to `body` as hunks of unchanged (" "), removed
// ("-") and added ("+") lines, each headed with its line number in the new
// version. Null when a full copy would be as cheap or the change is too
// large to diff.
export function noteDiff(base: string, body: string): string | null {
  if (base === body) return null;
  const a = base.split("\n");
  const b = body.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_DIFF_CELLS) return null;

  // Longest common subsequence over the changed middle.
  const n = midA.length;
  const m = midB.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  type Op = { kind: " " | "-" | "+"; text: string; line: number }; // line in the new version
  const ops: Op[] = [];
  for (let k = 0; k < start; k++) ops.push({ kind: " ", text: b[k], line: k + 1 });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && midA[i] === midB[j]) {
      ops.push({ kind: " ", text: midB[j], line: start + j + 1 });
      i++;
      j++;
    } else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) {
      ops.push({ kind: "-", text: midA[i], line: start + j + 1 });
      i++;
    } else {
      ops.push({ kind: "+", text: midB[j], line: start + j + 1 });
      j++;
    }
  }
  for (let k = endB; k < b.length; k++) ops.push({ kind: " ", text: b[k], line: k + 1 });

  // Keep changed lines and a little context around each run of them.
  const keep = new Array<boolean>(ops.length).fill(false);
  ops.forEach((op, k) => {
    if (op.kind === " ") return;
    for (let c = Math.max(0, k - DIFF_CONTEXT); c <= Math.min(ops.length - 1, k + DIFF_CONTEXT); c++) keep[c] = true;
  });
  const out: string[] = [];
  let open = false;
  ops.forEach((op, k) => {
    if (!keep[k]) {
      open = false;
      return;
    }
    if (!open) out.push(`@@ line ${op.line} @@`);
    open = true;
    out.push(`${op.kind}${op.text}`);
  });
  const diff = out.join("\n");
  return diff.length < body.length * 0.6 ? diff : null;
}

function noteContent(note: NonNullable<Turn["note"]>): string {
  const path = escapeAttr(note.path);
  if (note.base !== undefined && note.body.length <= MAX_NOTE_CHARS && note.base.length <= MAX_NOTE_CHARS) {
    const diff = noteDiff(note.base, note.body);
    if (diff !== null) {
      return `<note-changes path="${path}">\nThe note changed since you last saw it. Lines starting with "-" were removed and "+" added; the others are unchanged context. Line numbers are in the current version.\n${diff}\n</note-changes>`;
    }
  }
  return `<note path="${path}">\n${clip(note.body, MAX_NOTE_CHARS)}\n</note>`;
}

export function turnContent(turn: Turn, profile: Profile): string {
  const parts: string[] = [];
  if (turn.note) parts.push(noteContent(turn.note));
  if (turn.selection?.trim()) parts.push(`<selection>\n${clip(turn.selection, 20_000)}\n</selection>`);
  if (turn.goal?.trim()) parts.push(`<goal>${clip(turn.goal.trim(), 1000)}</goal>`);
  if (turn.style) {
    // The writer's own style first: it may rework a default of the same name.
    const style =
      profile.styles.find((s) => s.name === turn.style) ?? DEFAULT_STYLES.find((s) => s.name === turn.style);
    if (style) parts.push(`<style name="${escapeAttr(style.name)}">${style.description}</style>`);
  }
  parts.push(clip(turn.text.trim(), 8000));
  return parts.join("\n\n");
}

function toolLabel(name: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  switch (name) {
    case "read_note":
      return `Reading ${s("path").replace(/\.md$/i, "")}`;
    case "search_notes":
      return `Searching for “${s("query")}”`;
    case "get_backlinks":
      return `Finding links to ${s("path").replace(/\.md$/i, "")}`;
    case "list_notes":
      return s("folder") ? `Listing ${s("folder")}` : "Listing notes";
    default:
      return name;
  }
}

// suggest_change input is streamed eagerly, so the API doesn't validate it.
export function parseSuggestion(input: unknown): { quote: string; suggestion: string; reason: string } | null {
  if (!input || typeof input !== "object") return null;
  const { quote, suggestion, reason } = input as Record<string, unknown>;
  if (typeof quote !== "string" || typeof suggestion !== "string" || typeof reason !== "string") return null;
  if (!suggestion.trim()) return null;
  return { quote: quote.trim(), suggestion: suggestion.trim(), reason: reason.trim() };
}

export function parseQuestion(input: unknown): { quote: string; question: string } | null {
  if (!input || typeof input !== "object") return null;
  const { quote, question } = input as Record<string, unknown>;
  if (typeof quote !== "string" || typeof question !== "string" || !question.trim()) return null;
  return { quote: quote.trim(), question: question.trim() };
}

async function runTool(
  store: VaultStore,
  block: Anthropic.Beta.BetaToolUseBlock,
  emit: (e: AssistantEvent) => void
): Promise<ToolResult> {
  const input = (block.input ?? {}) as Record<string, unknown>;
  const result = (content: string, is_error = false): ToolResult => ({
    type: "tool_result",
    tool_use_id: block.id,
    content,
    ...(is_error ? { is_error } : {}),
  });

  if (block.name === "suggest_change") {
    const s = parseSuggestion(input);
    if (!s) return result("Invalid input: quote, suggestion and reason must be strings, suggestion not empty.", true);
    emit({ type: "suggestion", ...s });
    return result("Shown to the writer.");
  }
  if (block.name === "ask_question") {
    const q = parseQuestion(input);
    if (!q) return result("Invalid input: quote and question must be strings, question not empty.", true);
    emit({ type: "question", ...q });
    return result("Shown to the writer.");
  }
  if (!READ_TOOLS.has(block.name)) return result(`Unknown tool '${block.name}'.`, true);

  emit({ type: "tool", label: toolLabel(block.name, input) });
  try {
    return result(await callTool(store, block.name, input));
  } catch (e) {
    if (e instanceof ToolError) return result(e.message, true);
    throw e;
  }
}

// One user message through to the assistant's answer, using tools as it
// goes. `history` is the conversation so far, exactly as returned in
// earlier "done" events; the "done" event carries the entries to append.
export async function runChat(opts: {
  model: ModelTurn;
  store: VaultStore;
  profile: Profile;
  history: MessageParam[];
  turn: Turn;
  emit: (e: AssistantEvent) => void;
}): Promise<void> {
  const { model, store, emit } = opts;
  const added: MessageParam[] = [{ role: "user", content: turnContent(opts.turn, opts.profile) }];

  for (let step = 0; step < MAX_STEPS; step++) {
    const message = await model([...opts.history, ...added], (text) => emit({ type: "text", text }));
    if (message.usage) emit({ type: "usage", ...message.usage });
    added.push({ role: "assistant", content: message.content });

    if (message.stop_reason === "refusal") {
      emit({ type: "text", text: "\n\n*The assistant declined to answer this one.*" });
      break;
    }
    if (message.stop_reason === "pause_turn") continue;

    const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) break;
    if (message.stop_reason === "max_tokens") {
      // A tool call cut off mid-input: don't run it, and end the turn here
      // so the conversation stays valid.
      added.pop();
      emit({ type: "error", message: "The answer ran too long and was cut off." });
      return;
    }

    const results: ToolResult[] = [];
    for (const block of toolUses) results.push(await runTool(store, block, emit));
    added.push({ role: "user", content: results });

    if (step === MAX_STEPS - 1) {
      // Out of steps with tool results unanswered: close the turn cleanly.
      added.pop();
      added.pop();
      emit({ type: "text", text: "\n\n*Stopped after looking through too many notes. Ask again more narrowly?*" });
    }
  }

  emit({ type: "done", messages: added });
}
