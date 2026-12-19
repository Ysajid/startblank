import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { linkOptions, linkSource } from "../editor/linkComplete";

const PATHS = ["Ideas/On walking.md", "Daily/2026-12-19.md", "Walking.md", "Archive/Walking.md"];

function suggest(doc: string): CompletionResult | null {
  const state = EditorState.create({ doc });
  return linkSource(() => PATHS)(new CompletionContext(state, doc.length, false)) as CompletionResult | null;
}

describe("link suggestions", () => {
  it("name each note by its title, with its folder beside it", () => {
    const options = linkOptions(PATHS);
    expect(options.map((o) => o.label)).toEqual(["On walking", "2026-12-19", "Walking", "Walking"]);
    expect(options.map((o) => o.detail)).toEqual(["Ideas", "Daily", undefined, "Archive"]);
  });

  it("write a shared title with its folder, so the link finds the right note", () => {
    expect(linkOptions(PATHS).map((o) => o.info)).toEqual(["On walking", "2026-12-19", "Walking", "Archive/Walking"]);
  });

  it("open after [[ and two characters", () => {
    expect(suggest("See [[w")).toBeNull();
    const result = suggest("See [[wa");
    expect(result?.from).toBe("See [[".length);
    expect(result?.options).toHaveLength(PATHS.length);
  });

  it("stay closed outside an open link", () => {
    expect(suggest("walking")).toBeNull();
    expect(suggest("[[Walking]] and more")).toBeNull();
    expect(suggest("[[Walking|alias")).toBeNull();
  });
});
