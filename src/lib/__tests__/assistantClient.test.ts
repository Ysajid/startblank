import { describe, it, expect, vi } from "vitest";
import { findQuote } from "../quote";

vi.mock("../supabase", () => ({ supabase: {} }));
const { readEvents } = await import("../assistant");

async function* chunked(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  for (let i = 0; i < bytes.length; i += size) yield bytes.slice(i, i + size);
}

async function collect(text: string, size: number) {
  const out = [];
  for await (const e of readEvents(chunked(text, size))) out.push(e);
  return out;
}

describe("assistant event stream", () => {
  const stream =
    `data: ${JSON.stringify({ type: "text", text: "Walking — ভাবনা" })}\n\n` +
    `data: ${JSON.stringify({ type: "tool", label: "Reading Cities" })}\n\n` +
    `data: ${JSON.stringify({ type: "done", messages: [] })}\n\n`;

  it("reads events however the bytes are split, even inside a character", async () => {
    const expected = [
      { type: "text", text: "Walking — ভাবনা" },
      { type: "tool", label: "Reading Cities" },
      { type: "done", messages: [] },
    ];
    for (const size of [1, 3, 7, 1000]) expect(await collect(stream, size)).toEqual(expected);
  });

  it("reads a last event with no blank line after it", async () => {
    expect(await collect(`data: {"type":"error","message":"x"}`, 5)).toEqual([{ type: "error", message: "x" }]);
  });
});

describe("finding a suggestion's passage", () => {
  const doc = "First line.\nWalking is\nthinking (mostly).\nEnd.";

  it("matches across re-wrapped whitespace", () => {
    const at = findQuote(doc, "Walking is thinking (mostly).");
    expect(at && doc.slice(at.from, at.to)).toBe("Walking is\nthinking (mostly).");
  });

  it("treats the quote literally, not as a pattern", () => {
    expect(findQuote(doc, "(mostly).")).not.toBeNull();
    expect(findQuote(doc, "thinking (m.*")).toBeNull();
  });

  it("returns null for a passage that's gone or empty", () => {
    expect(findQuote(doc, "Running is thinking")).toBeNull();
    expect(findQuote(doc, "   ")).toBeNull();
  });
});
