import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { commentField, commentRange, setAnchors } from "../editor/comments";
import { parseNudges } from "../editor/nudges";
import { dropNoteStyles, moveNoteStyles } from "../noteStyles";

const body = "Walking is thinking. Cities are for walking.";

function start() {
  return EditorState.create({ doc: body, extensions: [commentField] });
}

describe("margin comments in the editor", () => {
  it("finds each comment's passage and keeps it while the text around it changes", () => {
    let s = start().update({
      effects: setAnchors.of([
        { id: "a", quote: "Cities are for walking." },
        { id: "b", quote: "Not in the note." },
        { id: "c", quote: "" },
      ]),
    }).state;
    expect(commentRange(s, "a")).toEqual({ from: 21, to: 44 });
    expect(commentRange(s, "b")).toBeNull();
    expect(commentRange(s, "c")).toBeNull();

    // Typing before the passage moves it; the passage itself is not looked up again.
    s = s.update({ changes: { from: 0, insert: "So. " } }).state;
    expect(commentRange(s, "a")).toEqual({ from: 25, to: 48 });
    s = s.update({ changes: { from: 25, to: 31, insert: "Towns" } }).state;
    expect(s.sliceDoc(commentRange(s, "a")!.from, commentRange(s, "a")!.to)).toBe("Towns are for walking.");

    // Adding a comment keeps the edited ranges of the others.
    s = s.update({ effects: setAnchors.of([{ id: "a", quote: "Cities are for walking." }, { id: "d", quote: "So." }]) }).state;
    expect(commentRange(s, "a")).toEqual({ from: 25, to: 47 });
    expect(commentRange(s, "d")).toEqual({ from: 0, to: 3 });
    expect(commentRange(s, "b")).toBeNull();

    // Deleting the whole passage loses it.
    s = s.update({ changes: { from: 24, to: 47 } }).state;
    expect(commentRange(s, "a")).toBeNull();
  });
});

describe("Ctrl+Space questions", () => {
  it("takes up to three questions, one per line, without bullets or chatter", () => {
    expect(
      parseNudges('Here are some questions:\n1. What happened next?\n- "Who was there?"\n• Why does it matter?\n* And then?')
    ).toEqual(["What happened next?", "Who was there?", "Why does it matter?"]);
    expect(parseNudges("No questions, sorry.")).toEqual([]);
  });
});

describe("each note's saved style", () => {
  it("follows notes and folders when they are renamed, and goes when they are deleted", () => {
    const s = { "a.md": "Essayist", "Trips/x.md": "Storyteller", "Trips/y/z.md": "Reporter", "Tripsy.md": "Note taker" };
    const { "a.md": _a, ...others } = s;
    expect(moveNoteStyles(s, "a.md", "b.md")).toEqual({ ...others, "b.md": "Essayist" });
    const folder = moveNoteStyles(s, "Trips", "Travel");
    expect(Object.keys(folder).sort()).toEqual(["Travel/x.md", "Travel/y/z.md", "Tripsy.md", "a.md"]);
    expect(moveNoteStyles(s, "none.md", "b.md")).toBe(s);
    expect(dropNoteStyles(s, "Trips")).toEqual({ "a.md": "Essayist", "Tripsy.md": "Note taker" });
    expect(dropNoteStyles(s, "none.md")).toBe(s);
  });
});
