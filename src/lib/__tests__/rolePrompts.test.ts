import { describe, expect, it } from "vitest";
import { DEFAULT_STYLES, rolePrompts } from "../../../supabase/functions/assistant/styles";

describe("role prompts", () => {
  it("every built-in style has its own, with distinct names", () => {
    for (const style of DEFAULT_STYLES) {
      const names = style.prompts.map((p) => p.name);
      expect(names.length, style.name).toBeGreaterThan(0);
      expect(new Set(names).size, style.name).toBe(names.length);
      for (const p of style.prompts) expect(p.prompt.length, p.name).toBeGreaterThan(40);
    }
  });

  it("are found by style name, and none for no style or an unknown one", () => {
    expect(rolePrompts("Storyteller").map((p) => p.name)).toContain("Character consistency");
    expect(rolePrompts("Essayist").map((p) => p.name)).toContain("Back it with facts");
    expect(rolePrompts("")).toEqual([]);
    expect(rolePrompts("My own style")).toEqual([]);
  });

  it("never ask Mirror to make up sources", () => {
    const facts = rolePrompts("Essayist").find((p) => p.name === "Back it with facts")!;
    expect(facts.prompt).toMatch(/Don't invent sources/);
  });
});
