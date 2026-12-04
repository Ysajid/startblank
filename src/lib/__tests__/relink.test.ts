import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { db, reset } from "./fakeVault";
import { relinkNote } from "../relink";

vi.mock("../vaultStorage", () => import("./fakeVault"));

beforeAll(() => {
  (globalThis as any).window = globalThis;
});
beforeEach(reset);

const S = (k: number) => ({ keystrokes: k, edits: 0, pasteEvents: 0, pastedChars: 0 });
const note = (body: string, pasteRanges: { start: number; length: number }[] = [], pastedChars = 0) => ({
  body,
  stats: { ...S(body.length), pastedChars },
  pasteRanges,
});

describe("relinkNote", () => {
  const before = ["Ideas/Walk.md", "Other.md", "Ideas/Other.md"];
  const after = ["Ideas/Stroll.md", "Other.md", "Ideas/Other.md"];
  const moves = new Map([["Ideas/Walk.md", "Ideas/Stroll.md"]]);

  it("rewrites title, path, alias and heading links in their own style", () => {
    const out = relinkNote(
      note("[[Walk]] [[Ideas/Walk]] [[walk|my walk]] [[Walk#Start]] [[ Walk ]] [[Ideas/Walk.md]] [[Other]]"),
      moves,
      before,
      after
    );
    expect(out!.body).toBe(
      "[[Stroll]] [[Ideas/Stroll]] [[Stroll|my walk]] [[Stroll#Start]] [[ Stroll ]] [[Ideas/Stroll.md]] [[Other]]"
    );
  });

  it("leaves code, unrelated notes and same-named notes alone", () => {
    expect(relinkNote(note("`[[Walk]]`\n```\n[[Walk]]\n```\n[[Other]]"), moves, before, after)).toBeNull();
    // [[Walk]] resolved to the top-level Walk, not the moved one
    const m = new Map([["Ideas/Walk.md", "Ideas/Stroll.md"]]);
    expect(relinkNote(note("[[Walk]]"), m, ["Walk.md", "Ideas/Walk.md"], ["Walk.md", "Ideas/Stroll.md"])).toBeNull();
  });

  it("switches to a path when the title would lead somewhere else", () => {
    const out = relinkNote(
      note("[[Walk]]"),
      new Map([["Ideas/Walk.md", "Ideas/Other.md"]]),
      ["Ideas/Walk.md", "Other.md"],
      ["Other.md", "Ideas/Other.md"]
    );
    expect(out!.body).toBe("[[Ideas/Other]]");
  });

  it("keeps the writing record in step: typed stays typed, pasted stays pasted", () => {
    // "pasted [[Walk]]" with the link pasted; "typed [[Walk]]" typed
    const body = "[[Walk]] typed. [[Walk]]";
    const out = relinkNote(note(body, [{ start: 16, length: 8 }], 8), moves, before, after)!;
    expect(out.body).toBe("[[Stroll]] typed. [[Stroll]]");
    expect(out.pasteRanges).toEqual([{ start: 18, length: 10 }]);
    expect(out.stats.pastedChars).toBe(10);
    expect(out.stats.keystrokes).toBe(body.length);
  });
});

describe("renaming through VaultSync", async () => {
  const { VaultSync } = await import("../vaultSync");

  it("updates links in open, unopened and unsaved notes, and on other devices", async () => {
    const a = new VaultSync();
    await a.start();
    const walk = a.createNote("Ideas/Walk.md");
    a.updateNote(walk, "see [[Walk]]", S(12), []);
    const linker = a.createNote("Linker.md");
    a.updateNote(linker, "go to [[Walk]] and [[Ideas/Walk|there]]", S(38), []);
    const far = a.createNote("Far.md");
    a.updateNote(far, "[[Walk]]", S(8), []);
    await a.flushNow();

    // b has Far listed but never opened, and an unsaved note of its own
    const b = new VaultSync();
    await b.start();
    const draft = b.createNote("Draft.md");
    b.updateNote(draft, "[[Walk]]!", S(9), []);
    const v = b.getSnapshot().versions[draft] ?? 0;

    await b.renameNote(walk, "Ideas/Stroll.md");
    expect(db.get("Linker.md")!.body).toBe("go to [[Stroll]] and [[Ideas/Stroll|there]]");
    expect(db.get("Far.md")!.body).toBe("[[Stroll]]");
    expect(db.get("Ideas/Stroll.md")!.body).toBe("see [[Stroll]]");
    expect(db.get("Draft.md")!.body).toBe("[[Stroll]]!");
    expect(b.getSnapshot().versions[draft]).toBe(v + 1); // open editor reloads
    expect(b.getSnapshot().notice).toBeNull();

    // Saved by the app with its record, so nothing reads as an outside edit
    await a.refresh();
    await a.ensureLoaded("Far.md");
    const farA = a.getSnapshot().notes["Far.md"];
    expect(farA.body).toBe("[[Stroll]]");
    expect(farA.pasteRanges).toEqual([]);
    expect(farA.stats.pastedChars).toBe(0);
  });

  it("updates path links when a folder is renamed", async () => {
    const a = new VaultSync();
    await a.start();
    a.updateNote(a.createNote("Ideas/Walk.md"), "x", S(1), []);
    a.updateNote(a.createNote("Index.md"), "[[Ideas/Walk]] and [[Walk]]", S(26), []);
    await a.flushNow();
    await a.renameFolder("Ideas", "Thoughts");
    expect(db.get("Index.md")!.body).toBe("[[Thoughts/Walk]] and [[Walk]]");
  });
});
