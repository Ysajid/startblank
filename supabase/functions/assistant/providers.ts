// The AI platforms Mirror can run on, each with the user's own key.
//
// Anthropic is called with its own SDK (index.ts). Every other platform is
// reached through the OpenAI Chat Completions protocol, which OpenAI,
// Google Gemini, OpenRouter, OpenCode Zen and most self-hosted servers
// speak. The conversation is kept in Anthropic's message format whatever
// the platform (see assistant.ts), so a chat can switch platforms midway;
// this file translates to and from Chat Completions at the edge.
//
// No Deno or SDK runtime imports (types only): the app imports the
// platform list, and the tests exercise the translation.

import type Anthropic from "npm:@anthropic-ai/sdk@1.10.0";
import type { ModelTurn, Usage } from "./assistant.ts";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlock = Anthropic.Beta.BetaContentBlock;
type Tool = Anthropic.Beta.BetaTool;

export type ProviderId = "anthropic" | "openai" | "gemini" | "openrouter" | "opencode" | "custom";

export interface Provider {
  id: ProviderId;
  name: string;
  // Chat Completions base URL; absent for Anthropic, and for a custom
  // endpoint, where the user gives it.
  baseUrl?: string;
  keyPattern: RegExp;
  keyPlaceholder: string;
  // Where to get a key, shown on the Profile page.
  keyUrl?: string;
  // An example model id. Platforms rename models often, so the user picks
  // one (with suggestions from the platform's own list).
  modelExample?: string;
  note?: string;
}

// Printable, no spaces: the shape of every key we don't know better.
const ANY_KEY = /^[\x21-\x7e]{8,500}$/;

export const ANTHROPIC_MODEL = "claude-opus-5-5";

export const PROVIDERS: Provider[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    keyPattern: /^sk-ant-[A-Za-z0-9_-]{20,300}$/,
    keyPlaceholder: "sk-ant-…",
    keyUrl: "https://console.anthropic.com",
    note: `Runs Claude Opus 5.5 (${ANTHROPIC_MODEL}).`,
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyPattern: /^sk-[\x21-\x7e]{16,500}$/,
    keyPlaceholder: "sk-…",
    keyUrl: "https://platform.openai.com/api-keys",
    modelExample: "gpt-5.5",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyPattern: ANY_KEY,
    keyPlaceholder: "AIza…",
    keyUrl: "https://aistudio.google.com/apikey",
    modelExample: "gemini-3.5-flash",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyPattern: /^sk-or-[\x21-\x7e]{16,500}$/,
    keyPlaceholder: "sk-or-…",
    keyUrl: "https://openrouter.ai/keys",
    modelExample: "deepseek/deepseek-v4",
    note: "One key for models from many labs. Pick one that supports tool calling.",
  },
  {
    id: "opencode",
    name: "OpenCode Zen",
    baseUrl: "https://opencode.ai/zen/v1",
    keyPattern: ANY_KEY,
    keyPlaceholder: "Your OpenCode Zen key",
    keyUrl: "https://opencode.ai/zen",
    modelExample: "glm-5.2",
    note: "Zen serves GPT and Claude models over other APIs: pick another model, such as GLM, Kimi, Qwen or DeepSeek.",
  },
  {
    id: "custom",
    name: "Other (OpenAI-compatible)",
    keyPattern: ANY_KEY,
    keyPlaceholder: "API key",
    modelExample: "llama-4-maverick",
    note: "Any server that speaks the OpenAI Chat Completions API over HTTPS and is reachable from the internet, such as Groq, Together or Mistral.",
  },
];

export function providerById(id: unknown): Provider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export const MAX_MODEL_CHARS = 200;
export const MAX_BASE_URL_CHARS = 500;

// A custom base URL: HTTPS, no credentials, query or fragment, no trailing
// slash. Null when it isn't one.
export function normalizeBaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  const out = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  return out.length <= MAX_BASE_URL_CHARS ? out : null;
}

// --- Chat Completions -------------------------------------------------------

export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  // Gemini's thought signature rides here and must be sent back with the
  // call, or Gemini refuses the next request.
  extra_content?: unknown;
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

// A tool_use block from a Chat Completions platform, carrying what that
// platform needs back. Anthropic never sees the extra field (forAnthropic).
type ToolUse = { type: "tool_use"; id: string; name: string; input: unknown; extra_content?: unknown };

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: "text"; text: string } => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n\n");
}

type Block = { type: string; [k: string]: unknown };

// The conversation for a Chat Completions request. Only text, tool calls
// and tool results cross over; Anthropic's thinking blocks don't.
export function toChatMessages(system: string, messages: MessageParam[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    const role = m.role as string;
    const content = m.content as string | Block[] | undefined;
    if (content === undefined) continue;
    if (role === "system") {
      const text = textOf(content);
      if (text) out.push({ role: "system", content: text });
      continue;
    }
    if (typeof content === "string") {
      out.push(role === "assistant" ? { role: "assistant", content } : { role: "user", content });
      continue;
    }
    if (role === "user") {
      // Tool results answer the assistant's calls, so they come first.
      for (const b of content) {
        if (b.type !== "tool_result") continue;
        const text = textOf(b.content);
        out.push({ role: "tool", tool_call_id: String(b.tool_use_id), content: b.is_error ? `Error: ${text}` : text });
      }
      const text = textOf(content);
      if (text) out.push({ role: "user", content: text });
      continue;
    }
    const text = textOf(content);
    const calls: ChatToolCall[] = content
      .filter((b) => b.type === "tool_use")
      .map((b) => {
        const t = b as unknown as ToolUse;
        return {
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: JSON.stringify(t.input ?? {}) },
          ...(t.extra_content !== undefined ? { extra_content: t.extra_content } : {}),
        };
      });
    if (!text && calls.length === 0) continue;
    out.push({ role: "assistant", content: text || null, ...(calls.length > 0 ? { tool_calls: calls } : {}) });
  }
  return out;
}

// The conversation as Anthropic takes it: without fields only other
// platforms use, which Anthropic would refuse.
export function forAnthropic(messages: MessageParam[]): MessageParam[] {
  return messages.map((m) => {
    const content = m.content as string | Block[] | undefined;
    if (!Array.isArray(content) || !content.some((b) => b.type === "tool_use" && "extra_content" in b)) return m;
    const cleaned = content.map((b) => {
      if (b.type !== "tool_use" || !("extra_content" in b)) return b;
      const { extra_content: _, ...rest } = b;
      return rest;
    });
    return { ...m, content: cleaned } as MessageParam;
  });
}

export function toChatTools(tools: Tool[]) {
  return tools.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description ?? "", parameters: t.input_schema },
  }));
}

const STOP_REASONS: Record<string, string> = {
  stop: "end_turn",
  tool_calls: "tool_use",
  function_call: "tool_use",
  length: "max_tokens",
  content_filter: "refusal",
};

// Builds one assistant message from streamed Chat Completions chunks.
export class ChatAccumulator {
  private text = "";
  private calls: { id: string; name: string; args: string; extra?: unknown }[] = [];
  private finish: string | null = null;
  private usage: Usage | undefined;

  constructor(private onText: (text: string) => void, private newId = () => `call_${crypto.randomUUID().replace(/-/g, "")}`) {}

  push(chunk: unknown) {
    const c = chunk as {
      choices?: { delta?: { content?: unknown; tool_calls?: unknown[] }; finish_reason?: string | null }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
    };
    if (c.usage) {
      const cached = c.usage.prompt_tokens_details?.cached_tokens ?? 0;
      this.usage = {
        input: Math.max(0, (c.usage.prompt_tokens ?? 0) - cached),
        output: c.usage.completion_tokens ?? 0,
        cacheRead: cached,
        cacheWrite: 0,
      };
    }
    const choice = c.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) this.finish = choice.finish_reason;
    const delta = choice.delta;
    if (!delta) return;
    if (typeof delta.content === "string" && delta.content) {
      this.text += delta.content;
      this.onText(delta.content);
    }
    for (const raw of delta.tool_calls ?? []) {
      const t = raw as { index?: number; id?: string; function?: { name?: string; arguments?: string }; extra_content?: unknown };
      const index = typeof t.index === "number" ? t.index : this.calls.length;
      const call = (this.calls[index] ??= { id: "", name: "", args: "" });
      if (t.id) call.id = t.id;
      if (t.function?.name && !call.name) call.name = t.function.name;
      if (typeof t.function?.arguments === "string") call.args += t.function.arguments;
      if (t.extra_content !== undefined) call.extra = t.extra_content;
    }
  }

  result(): { content: ContentBlock[]; stop_reason: string | null; usage?: Usage } {
    const content: (ContentBlock | ToolUse)[] = [];
    if (this.text) content.push({ type: "text", text: this.text, citations: null });
    for (const call of this.calls) {
      if (!call?.name) continue;
      let input: unknown = {};
      try {
        input = call.args.trim() ? JSON.parse(call.args) : {};
      } catch {
        // Left empty: the tool then reports invalid input to the model.
      }
      content.push({
        type: "tool_use",
        id: call.id || this.newId(),
        name: call.name,
        input,
        ...(call.extra !== undefined ? { extra_content: call.extra } : {}),
      });
    }
    const hasCalls = content.some((b) => b.type === "tool_use");
    // Some platforms say "stop" even after tool calls.
    const stop = hasCalls && this.finish !== "length" ? "tool_use" : (STOP_REASONS[this.finish ?? "stop"] ?? "end_turn");
    return { content: content as ContentBlock[], stop_reason: stop, usage: this.usage };
  }
}

// The JSON payloads of a server-sent-events stream, until [DONE].
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (block: string) =>
    block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("\n");
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = done ? "" : blocks.pop()!;
      for (const block of blocks) {
        const data = parse(block);
        if (!data) continue;
        if (data === "[DONE]") return;
        yield JSON.parse(data);
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

// An error from a Chat Completions platform, with its HTTP status.
export class ProviderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function providerError(res: Response): Promise<ProviderError> {
  const body = await res.text().catch(() => "");
  let message = body.slice(0, 300);
  try {
    const j = JSON.parse(body);
    const e = Array.isArray(j) ? j[0]?.error : j?.error;
    if (typeof e?.message === "string") message = e.message;
    else if (typeof e === "string") message = e;
  } catch {
    // not JSON
  }
  return new ProviderError(res.status, message || res.statusText);
}

export interface ChatEndpoint {
  baseUrl: string;
  apiKey: string;
  model: string;
}

function requestHeaders(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
}

// One model call over Chat Completions, streamed, as runChat expects it.
export function chatCompletionsTurn(opts: {
  endpoint: ChatEndpoint;
  system: string;
  tools: Tool[];
  signal?: AbortSignal;
  fetch?: typeof fetch;
}): ModelTurn {
  const doFetch = opts.fetch ?? fetch;
  const tools = toChatTools(opts.tools);
  return async (messages, onText) => {
    const res = await doFetch(`${opts.endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      headers: requestHeaders(opts.endpoint.apiKey),
      body: JSON.stringify({
        model: opts.endpoint.model,
        messages: toChatMessages(opts.system, messages),
        tools,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: opts.signal,
    });
    if (!res.ok) throw await providerError(res);
    if (!res.body) throw new ProviderError(502, "The response had no body.");
    const acc = new ChatAccumulator(onText);
    for await (const chunk of sseData(res.body)) {
      const err = (chunk as { error?: { message?: string; code?: number } }).error;
      if (err) throw new ProviderError(typeof err.code === "number" ? err.code : 502, err.message ?? "Stream error.");
      acc.push(chunk);
    }
    return acc.result();
  };
}

// Checks a key and model with the smallest real request.
export async function checkEndpoint(endpoint: ChatEndpoint, doFetch: typeof fetch = fetch): Promise<void> {
  const res = await doFetch(`${endpoint.baseUrl}/chat/completions`, {
    method: "POST",
    headers: requestHeaders(endpoint.apiKey),
    body: JSON.stringify({ model: endpoint.model, messages: [{ role: "user", content: "Reply with the word OK." }] }),
  });
  if (!res.ok) throw await providerError(res);
  await res.body?.cancel();
}

// The platform's model ids, for suggestions. Empty when it won't list them.
export async function listModels(baseUrl: string, apiKey: string, doFetch: typeof fetch = fetch): Promise<string[]> {
  const res = await doFetch(`${baseUrl}/models`, { headers: requestHeaders(apiKey) });
  if (!res.ok) throw await providerError(res);
  const body = (await res.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
  const ids = (body?.data ?? [])
    .map((m) => (typeof m?.id === "string" ? m.id.replace(/^models\//, "") : ""))
    .filter((id) => id && id.length <= MAX_MODEL_CHARS);
  return [...new Set(ids)].sort().slice(0, 1000);
}
