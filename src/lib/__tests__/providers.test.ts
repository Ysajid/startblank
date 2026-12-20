import { describe, it, expect } from "vitest";
import {
  ChatAccumulator,
  chatCompletionsTurn,
  forAnthropic,
  listModels,
  normalizeBaseUrl,
  PROVIDERS,
  providerById,
  toChatMessages,
} from "../../../supabase/functions/assistant/providers";
import { TOOLS } from "../../../supabase/functions/assistant/assistant";

function sse(chunks: unknown[]): ReadableStream<Uint8Array> {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  const bytes = new TextEncoder().encode(text);
  // Split mid-event, to exercise buffering.
  return new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  });
}

describe("providers", () => {
  it("lists each platform once, with keys checked by shape", () => {
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length);
    expect(providerById("anthropic")!.keyPattern.test("sk-ant-api03-abcdefghijklmnopqrstuv")).toBe(true);
    expect(providerById("openrouter")!.keyPattern.test("sk-ant-api03-abcdefghijklmnopqrstuv")).toBe(false);
    expect(providerById("gemini")!.keyPattern.test("has a space in it")).toBe(false);
    expect(providerById("nope")).toBeUndefined();
    for (const p of PROVIDERS) expect(p.id === "anthropic" || p.id === "custom" || !!p.baseUrl).toBe(true);
  });

  it("accepts only plain https base URLs", () => {
    expect(normalizeBaseUrl("https://api.groq.com/openai/v1/")).toBe("https://api.groq.com/openai/v1");
    expect(normalizeBaseUrl(" https://example.com ")).toBe("https://example.com");
    expect(normalizeBaseUrl("http://example.com/v1")).toBeNull();
    expect(normalizeBaseUrl("https://user:pw@example.com/v1")).toBeNull();
    expect(normalizeBaseUrl("https://example.com/v1?x=1")).toBeNull();
    expect(normalizeBaseUrl("not a url")).toBeNull();
  });

  it("translates the conversation to Chat Completions", () => {
    const out = toChatMessages("SYS", [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "hmm", signature: "s" } as any,
          { type: "text", text: "Let me look." },
          { type: "tool_use", id: "call_1", name: "read_note", input: { path: "A.md" }, extra_content: { google: { thought_signature: "sig" } } } as any,
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "call_1", content: "body" },
          { type: "text", text: "and?" },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "call_2", content: [{ type: "text", text: "nope" }], is_error: true }] },
    ]);
    expect(out).toEqual([
      { role: "system", content: "SYS" },
      { role: "user", content: "hi" },
      {
        role: "assistant",
        content: "Let me look.",
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "read_note", arguments: '{"path":"A.md"}' },
            extra_content: { google: { thought_signature: "sig" } },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "body" },
      { role: "user", content: "and?" },
      { role: "tool", tool_call_id: "call_2", content: "Error: nope" },
    ]);
  });

  it("strips other platforms' fields before Anthropic sees them", () => {
    const history: any[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: [{ type: "tool_use", id: "c", name: "list_notes", input: {}, extra_content: { x: 1 } }] },
    ];
    const out = forAnthropic(history) as any[];
    expect(out[0]).toBe(history[0]);
    expect(out[1].content[0]).toEqual({ type: "tool_use", id: "c", name: "list_notes", input: {} });
    expect(history[1].content[0].extra_content).toEqual({ x: 1 });
  });

  it("builds a message from streamed chunks", () => {
    const texts: string[] = [];
    const acc = new ChatAccumulator((t) => texts.push(t), () => "gen");
    acc.push({ choices: [{ delta: { content: "Hel" } }] });
    acc.push({ choices: [{ delta: { content: "lo" } }] });
    acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: "a", function: { name: "search_notes", arguments: '{"que' } }] } }] });
    acc.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ry":"x"}' } }] } }] });
    acc.push({ choices: [{ delta: { tool_calls: [{ index: 1, function: { name: "list_notes", arguments: "{bad" } }] } }] });
    acc.push({ choices: [{ delta: {}, finish_reason: "stop" }] });
    acc.push({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 40 } } });
    expect(texts).toEqual(["Hel", "lo"]);
    expect(acc.result()).toEqual({
      content: [
        { type: "text", text: "Hello", citations: null },
        { type: "tool_use", id: "a", name: "search_notes", input: { query: "x" } },
        { type: "tool_use", id: "gen", name: "list_notes", input: {} },
      ],
      // "stop" after tool calls still means tool use.
      stop_reason: "tool_use",
      usage: { input: 60, output: 7, cacheRead: 40, cacheWrite: 0 },
    });
  });

  it("maps finish reasons", () => {
    const end = (finish: string) => {
      const acc = new ChatAccumulator(() => {});
      acc.push({ choices: [{ delta: { content: "x" }, finish_reason: finish }] });
      return acc.result().stop_reason;
    };
    expect(end("stop")).toBe("end_turn");
    expect(end("length")).toBe("max_tokens");
    expect(end("content_filter")).toBe("refusal");
  });

  it("streams a turn over Chat Completions", async () => {
    let request: any;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      request = { url, init, body: JSON.parse(init.body as string) };
      return new Response(
        sse([
          { choices: [{ delta: { content: "Hi " } }] },
          { choices: [{ delta: { content: "there" }, finish_reason: "stop" }] },
          { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } },
        ])
      );
    }) as unknown as typeof fetch;
    const turn = chatCompletionsTurn({
      endpoint: { baseUrl: "https://example.com/v1", apiKey: "k", model: "m-1" },
      system: "SYS",
      tools: TOOLS,
      fetch: fakeFetch,
    });
    const texts: string[] = [];
    const message = await turn([{ role: "user", content: "hello" }], (t) => texts.push(t));
    expect(request.url).toBe("https://example.com/v1/chat/completions");
    expect(request.init.headers.Authorization).toBe("Bearer k");
    expect(request.body.model).toBe("m-1");
    expect(request.body.stream).toBe(true);
    expect(request.body.messages[0]).toEqual({ role: "system", content: "SYS" });
    expect(request.body.tools.map((t: any) => t.function.name)).toEqual(TOOLS.map((t) => t.name));
    expect(texts.join("")).toBe("Hi there");
    expect(message.stop_reason).toBe("end_turn");
    expect(message.usage).toEqual({ input: 10, output: 2, cacheRead: 0, cacheWrite: 0 });
  });

  it("reports a platform's error with its status", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 })) as unknown as typeof fetch;
    const turn = chatCompletionsTurn({
      endpoint: { baseUrl: "https://example.com/v1", apiKey: "k", model: "m" },
      system: "",
      tools: [],
      fetch: fakeFetch,
    });
    await expect(turn([{ role: "user", content: "x" }], () => {})).rejects.toMatchObject({ status: 401, message: "bad key" });
  });

  it("lists model ids, without Gemini's models/ prefix", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ data: [{ id: "models/gemini-b" }, { id: "a" }, { id: "a" }, {}] }))) as unknown as typeof fetch;
    expect(await listModels("https://example.com", "k", fakeFetch)).toEqual(["a", "gemini-b"]);
  });
});
