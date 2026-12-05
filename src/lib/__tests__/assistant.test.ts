import { describe, it, expect } from "vitest";
import {
  noteDiff,
  runChat,
  systemPrompt,
  turnContent,
  TOOLS,
  MAX_STEPS,
  type AssistantEvent,
  type ModelTurn,
  type Profile,
} from "../../../supabase/functions/assistant/assistant";
import { keyHint, openKey, sealKey } from "../../../supabase/functions/assistant/keys";
import { DEFAULT_STYLES } from "../../../supabase/functions/assistant/styles";
import type { VaultStore } from "../../../supabase/functions/vault-mcp/mcp";

const profile: Profile = {
  displayName: "Ada",
  bio: "Writes about cities.",
  styles: [{ name: "Essay", description: "Long sentences, first person." }],
};

const notes = new Map([
  ["Ideas/Walking.md", "Walking is thinking. See [[Cities]]."],
  ["Cities.md", "Cities are for walking."],
]);

const writes: string[] = [];
const store: VaultStore = {
  async list() {
    return [...notes.keys()].map((path) => ({ path, version: 1, updated_at: "t", updated_by: "app" }));
  },
  async read(path) {
    const body = notes.get(path);
    return body === undefined ? null : { body, version: 1, updated_by: "app" };
  },
  async search(query) {
    return [...notes].filter(([, b]) => b.includes(query)).map(([path, body]) => ({ path, body }));
  },
  async backlinks() {
    return [];
  },
  async write(path) {
    writes.push(path);
    return 2;
  },
};

// A scripted model: each call returns the next reply, recording what it saw.
function script(...replies: { content: any[]; stop_reason: string; usage?: any }[]) {
  const seen: any[][] = [];
  const model: ModelTurn = async (messages, onText) => {
    seen.push(structuredClone(messages));
    const reply = replies.shift() ?? { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" };
    for (const b of reply.content) if (b.type === "text") onText(b.text);
    return reply as any;
  };
  return { model, seen };
}

async function chat(model: ModelTurn, text = "Ask me questions", history: any[] = []) {
  const events: AssistantEvent[] = [];
  await runChat({ model, store, profile, history, turn: { text }, emit: (e) => events.push(e) });
  return events;
}

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

describe("assistant", () => {
  it("offers only read tools, suggestions and questions, never a write", () => {
    const names = TOOLS.map((t) => t.name).sort();
    expect(names).toEqual(["ask_question", "get_backlinks", "list_notes", "read_note", "search_notes", "suggest_change"]);
  });

  it("puts the writer's profile in the system prompt", () => {
    const s = systemPrompt(profile);
    expect(s).toContain("Ada");
    expect(s).toContain("- Essay: Long sentences, first person.");
    expect(systemPrompt({ displayName: "", bio: "", styles: [] })).not.toContain("<writer>");
  });

  it("tags the note, selection, goal and a known style", () => {
    const c = turnContent(
      {
        text: "Suggest changes",
        note: { path: 'A "b".md', body: "Hello" },
        selection: "Hello",
        goal: "Persuade a sceptic",
        style: "Essay",
      },
      profile
    );
    expect(c).toContain('<note path="A &quot;b&quot;.md">\nHello\n</note>');
    expect(c).toContain("<selection>\nHello\n</selection>");
    expect(c).toContain("<goal>Persuade a sceptic</goal>");
    expect(c).toContain('<style name="Essay">Long sentences, first person.</style>');
    expect(c.endsWith("Suggest changes")).toBe(true);
    // A style that is neither in the profile nor a default is ignored.
    expect(turnContent({ text: "x", style: "Nope" }, profile)).toBe("x");
  });

  it("falls back to the default styles, which the writer's own override", () => {
    const reporter = DEFAULT_STYLES.find((s) => s.name === "Reporter")!;
    expect(turnContent({ text: "x", style: "Reporter" }, profile)).toContain(
      `<style name="Reporter">${reporter.description}</style>`
    );
    const own: Profile = { ...profile, styles: [{ name: "Reporter", description: "Mine." }] };
    expect(turnContent({ text: "x", style: "Reporter" }, own)).toContain('<style name="Reporter">Mine.</style>');
    // The defaults don't go in the system prompt: they aren't the writer's.
    expect(systemPrompt(profile)).not.toContain("Reporter");
  });

  it("streams a plain answer and returns the turn to append", async () => {
    const { model } = script({ content: [{ type: "text", text: "What do you mean by thinking?" }], stop_reason: "end_turn" });
    const events = await chat(model);
    expect(events[0]).toEqual({ type: "text", text: "What do you mean by thinking?" });
    const done = events[events.length - 1] as Extract<AssistantEvent, { type: "done" }>;
    expect(done.type).toBe("done");
    expect(done.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("reads notes with tools, then answers with them in context", async () => {
    const { model, seen } = script(
      { content: [toolUse("t1", "read_note", { path: "Cities.md" })], stop_reason: "tool_use" },
      { content: [{ type: "text", text: "Your Cities note agrees." }], stop_reason: "end_turn" }
    );
    const events = await chat(model);
    expect(events).toContainEqual({ type: "tool", label: "Reading Cities" });
    const results = seen[1][seen[1].length - 1].content;
    expect(results[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
    expect(results[0].content).toContain("Cities are for walking.");
    const done = events[events.length - 1] as any;
    expect(done.messages.map((m: any) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("shows suggestions as cards and applies nothing", async () => {
    const { model, seen } = script(
      {
        content: [
          toolUse("s1", "suggest_change", { quote: "Walking is thinking.", suggestion: "Say what kind.", reason: "Vague." }),
          toolUse("s2", "suggest_change", { quote: 3 }),
        ],
        stop_reason: "tool_use",
      },
      { content: [{ type: "text", text: "Two thoughts." }], stop_reason: "end_turn" }
    );
    const events = await chat(model, "Suggest changes");
    expect(events.filter((e) => e.type === "suggestion")).toEqual([
      { type: "suggestion", quote: "Walking is thinking.", suggestion: "Say what kind.", reason: "Vague." },
    ]);
    const results = seen[1][seen[1].length - 1].content;
    expect(results[0]).toMatchObject({ content: "Shown to the writer." });
    expect(results[1]).toMatchObject({ is_error: true });
    expect(writes).toEqual([]);
  });

  it("puts questions in the margin beside their passage", async () => {
    const { model, seen } = script(
      {
        content: [
          toolUse("q1", "ask_question", { quote: "Walking is thinking.", question: " Thinking about what? " }),
          toolUse("q2", "ask_question", { quote: "x", question: "  " }),
        ],
        stop_reason: "tool_use",
      },
      { content: [{ type: "text", text: "Two questions." }], stop_reason: "end_turn" }
    );
    const events = await chat(model, "Ask me questions");
    expect(events.filter((e) => e.type === "question")).toEqual([
      { type: "question", quote: "Walking is thinking.", question: "Thinking about what?" },
    ]);
    const results = seen[1][seen[1].length - 1].content;
    expect(results[0]).toMatchObject({ content: "Shown to the writer." });
    expect(results[1]).toMatchObject({ is_error: true });
  });

  it("refuses a write tool even if the model asks for one", async () => {
    const { model, seen } = script(
      { content: [toolUse("w1", "write_note", { path: "X.md", body: "hi" })], stop_reason: "tool_use" },
      { content: [{ type: "text", text: "Sorry." }], stop_reason: "end_turn" }
    );
    await chat(model);
    expect(seen[1][seen[1].length - 1].content[0]).toMatchObject({ is_error: true });
    expect(writes).toEqual([]);
  });

  it("passes a bad path back as a tool error rather than failing", async () => {
    const { model, seen } = script(
      { content: [toolUse("t1", "read_note", { path: "../etc" })], stop_reason: "tool_use" },
      { content: [{ type: "text", text: "Hm." }], stop_reason: "end_turn" }
    );
    await chat(model);
    expect(seen[1][seen[1].length - 1].content[0]).toMatchObject({ is_error: true });
  });

  it("drops a tool call cut off at max_tokens instead of running it", async () => {
    const { model } = script({ content: [toolUse("t1", "read_note", { path: "Cit" })], stop_reason: "max_tokens" });
    const events = await chat(model);
    expect(events).toContainEqual({ type: "error", message: "The answer ran too long and was cut off." });
    expect(events.some((e) => e.type === "tool")).toBe(false);
    expect(events.some((e) => e.type === "done")).toBe(false);
  });

  it("stops after too many steps and leaves a valid conversation", async () => {
    const loop = Array.from({ length: MAX_STEPS }, (_, i) => ({
      content: [toolUse(`t${i}`, "list_notes", {})],
      stop_reason: "tool_use",
    }));
    const { model } = script(...loop);
    const events = await chat(model);
    const done = events[events.length - 1] as any;
    expect(done.type).toBe("done");
    // Ends on a user turn of tool results answered by an assistant turn, or
    // on the assistant's last complete step: never on an unanswered tool_use.
    const last = done.messages[done.messages.length - 1];
    expect(last.role).toBe("user");
    expect(done.messages[done.messages.length - 2].content.some((b: any) => b.type === "tool_use")).toBe(true);
  });

  it("sends the earlier conversation along", async () => {
    const { model, seen } = script();
    const history = [
      { role: "user", content: "first" },
      { role: "assistant", content: [{ type: "text", text: "reply" }] },
    ];
    await chat(model, "second", history);
    expect(seen[0].map((m: any) => m.content)).toEqual(["first", [{ type: "text", text: "reply" }], "second"]);
  });
});

// Deno has WebCrypto as a global; older Node keeps it in node:crypto.
// (Dynamic name: the app has no Node type declarations.)
const nodeCrypto = "node:crypto";
(globalThis as any).crypto ??= (await import(/* @vite-ignore */ nodeCrypto)).webcrypto;

describe("assistant keys", () => {
  const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
  const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123";

  it("round-trips a key for its owner only", async () => {
    const sealed = await sealKey(secret, "owner-1", key);
    expect(sealed).not.toContain("sk-ant");
    expect(await openKey(secret, "owner-1", sealed)).toBe(key);
    await expect(openKey(secret, "owner-2", sealed)).rejects.toThrow();
  });

  it("shows only the last four characters", () => {
    expect(keyHint(key)).toBe("…0123");
  });

  describe("note changes", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} about walking and cities.`).join("\n");

    it("sends only the changed lines, with context and line numbers", () => {
      const edited = long.replace("Paragraph 20 about", "Paragraph 20, rewritten, about");
      const d = noteDiff(long, edited)!;
      expect(d).toBe(
        [
          "@@ line 18 @@",
          " Paragraph 18 about walking and cities.",
          " Paragraph 19 about walking and cities.",
          "-Paragraph 20 about walking and cities.",
          "+Paragraph 20, rewritten, about walking and cities.",
          " Paragraph 21 about walking and cities.",
          " Paragraph 22 about walking and cities.",
        ].join("\n")
      );
    });

    it("keeps separate hunks for distant edits, and handles added and removed lines", () => {
      const lines = long.split("\n");
      const edited = ["New opening.", ...lines.slice(0, 30), ...lines.slice(31)].join("\n");
      const d = noteDiff(long, edited)!;
      expect(d.match(/^@@/gm)).toHaveLength(2);
      expect(d).toContain("@@ line 1 @@\n+New opening.\n Paragraph 1");
      expect(d).toContain("-Paragraph 31 about walking and cities.");
    });

    it("falls back to a full copy when most of the note changed", () => {
      expect(noteDiff("one\ntwo", "three\nfour")).toBeNull();
      expect(noteDiff(long, long)).toBeNull();
    });

    it("tags changes against the version the assistant saw", () => {
      const edited = long.replace("Paragraph 5 about", "Paragraph 5, now longer, about");
      const c = turnContent({ text: "And now?", note: { path: "W.md", body: edited, base: long } }, profile);
      expect(c).toContain('<note-changes path="W.md">');
      expect(c).toContain("+Paragraph 5, now longer, about walking and cities.");
      expect(c).not.toContain("Paragraph 30");
      // Without a base, or with a rewrite, the whole note goes.
      expect(turnContent({ text: "x", note: { path: "W.md", body: edited } }, profile)).toContain('<note path="W.md">');
      expect(turnContent({ text: "x", note: { path: "W.md", body: "fresh", base: long } }, profile)).toContain(
        '<note path="W.md">\nfresh\n</note>'
      );
    });
  });

  it("reports token usage for each model call", async () => {
    const usage = { input: 10, output: 5, cacheRead: 100, cacheWrite: 20 };
    const { model } = script(
      { content: [toolUse("t1", "read_note", { path: "Cities.md" })], stop_reason: "tool_use", usage },
      { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", usage }
    );
    const events = await chat(model);
    expect(events.filter((e) => e.type === "usage")).toEqual([
      { type: "usage", ...usage },
      { type: "usage", ...usage },
    ]);
  });
});
