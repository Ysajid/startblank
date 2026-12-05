// Writes the expected results of the web app's record code for a set of
// inputs, so the Android port (app/src/test/.../RecordFixturesTest.kt) can
// check it marks exactly the same characters.
//
//   npx vite-node android/scripts/record-fixtures.ts

import { writeFileSync } from "node:fs";
import { diffHunks, loadNote, serializeRecord } from "../../src/lib/noteFile";
import { computeBlankScore } from "../../src/lib/blankScore";

const S = (keystrokes: number, edits = 0, pasteEvents = 0, pastedChars = 0) => ({ keystrokes, edits, pasteEvents, pastedChars });

const pairs: [string, string][] = [
  ["hello world\nsecond\n", "hello brave world\nsecond\n"],
  ["আমি লিখি\n", "আমি নিজে লিখি\n"],
  ["a\nb\nc\n", "a\nX\nb\nc\nY\n"],
  ["", "# Fresh\nall new\n"],
  ["gone entirely\n", ""],
  ["Emoji 😀 here, and more.\n", "Emoji 😀🎉 here — and much more!\n"],
  ["non breaking space and tabs\tok\n", "non breaking  space, tabs\tstill ok\n"],
  ["one two three four five\nsix seven\n", "one 2 three four FIVE\nsix seven eight\n"],
  ["No trailing newline", "No trailing newline, now longer"],
  ["日本語の文章です。\n二行目。\n", "日本語の長い文章です。\n二行目!\n"],
];

const records = [
  // Record matches the body: loaded as is.
  { body: "hello\n", record: serializeRecord({ body: "hello\n", stats: S(6), pasteRanges: [] }) },
  // Edited outside: new text marked.
  {
    body: "hello brave world\nAI summary line\n",
    record: serializeRecord({ body: "hello world\n", stats: S(12), pasteRanges: [] }),
  },
  // Outside edit deleting part of a pasted range.
  {
    body: "keep this. tail\n",
    record: serializeRecord({ body: "keep PASTED this. tail\n", stats: S(16, 1, 1, 7), pasteRanges: [{ start: 5, length: 7 }] }),
  },
  // No record: everything written elsewhere.
  { body: "# From an agent\nstuff\n", record: null },
  // Unreadable record.
  { body: "x\n", record: "{not json" },
  // Imported flag survives.
  { body: "imported\n", record: serializeRecord({ body: "imported\n", stats: S(0), pasteRanges: [], imported: true }) },
  // CRLF normalised.
  { body: "line one\r\nline two\r\n", record: serializeRecord({ body: "line one\nline two\n", stats: S(18), pasteRanges: [] }) },
  // v1 frontmatter record.
  {
    body: '---\ntags: x\nstartblank:{"v":1,"keystrokes":5,"edits":0,"pasteEvents":0,"pastedChars":0,"pasted":[]}\n---\nHello\n',
    record: null,
  },
];

const scores = [
  [S(0), 0],
  [S(100), 100],
  [S(100, 10), 100],
  [S(80, 5, 1, 20), 100],
  [S(10, 0, 3, 500), 510],
  [S(1000, 300, 2, 40), 900],
] as const;

const fixtures = {
  diffs: pairs.map(([a, b]) => ({ a, b, hunks: diffHunks(a, b) })),
  loads: records.map(({ body, record }) => ({ body, record, ...loadNote(body, record) })),
  scores: scores.map(([stats, length]) => ({ stats, length, score: computeBlankScore(stats, length) })),
};

const out = new URL("../app/src/test/resources/record-fixtures.json", import.meta.url);
writeFileSync(out, JSON.stringify(fixtures, null, 1) + "\n");
console.log(`wrote ${out.pathname}`);
