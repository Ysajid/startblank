import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { handleBody, type VaultStore } from "../../../supabase/functions/vault-mcp/mcp";
import { agentWrite, db, reset } from "./fakeVault";

vi.mock("../vaultStorage", () => import("./fakeVault"));

beforeAll(() => {
  (globalThis as any).window = globalThis;
});
beforeEach(reset);

// The function's store, over the same in-memory vault the app tests use.
function store(): VaultStore {
  return {
    async list() {
      return [...db].map(([path, n]) => ({ path, version: n.version, updated_at: "t", updated_by: "app" }));
    },
    async read(path) {
      const n = db.get(path);
      return n ? { body: n.body, version: n.version, updated_by: "app" } : null;
    },
    async search(query) {
      return [...db].filter(([, n]) => n.body.includes(query)).map(([path, n]) => ({ path, body: n.body }));
    },
    async backlinks(targets) {
      const { linkTargets } = await import("../wikilinks");
      return [...db]
        .filter(([, n]) => linkTargets(n.body).some((t) => targets.includes(t.replace(/\.md$/i, "").toLowerCase())))
        .map(([p]) => p);
    },
    async write(path, body, base) {
      const current = db.get(path);
      if (base === null ? current : current?.version !== base) return null;
      agentWrite(path, body);
      return db.get(path)!.version;
    },
  };
}

let nextId = 1;
async function call(name: string, args: Record<string, unknown>) {
  const res = (await handleBody(store(), {
    jsonrpc: "2.0",
    id: nextId++,
    method: "tools/call",
    params: { name, arguments: args },
  })) as any;
  return { text: res.result.content[0].text as string, isError: !!res.result.isError };
}

const S = (k: number) => ({ keystrokes: k, edits: 0, pasteEvents: 0, pastedChars: 0 });

describe("vault MCP server", () => {
  it("speaks the protocol", async () => {
    const init = (await handleBody(store(), {
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } },
    })) as any;
    expect(init.result.protocolVersion).toBe("2025-03-26");
    expect(init.result.capabilities.tools).toBeDefined();
    expect(await handleBody(store(), { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    const list = (await handleBody(store(), { jsonrpc: "2.0", id: 1, method: "tools/list" })) as any;
    expect(list.result.tools.map((t: any) => t.name)).toEqual([
      "list_notes",
      "read_note",
      "search_notes",
      "get_backlinks",
      "write_note",
    ]);
    const missing = (await handleBody(store(), { jsonrpc: "2.0", id: 2, method: "nope" })) as any;
    expect(missing.error.code).toBe(-32601);
  });

  it("creates, reads, and refuses stale or clobbering writes", async () => {
    expect((await call("write_note", { path: "Ideas/A.md", body: "from agent" })).text).toMatch(/version 1/);
    expect((await call("write_note", { path: "Ideas/A.md", body: "again" })).isError).toBe(true);
    const read = await call("read_note", { path: "Ideas/A.md" });
    expect(read.text).toContain("version: 1");
    expect(read.text).toContain("from agent");
    expect((await call("write_note", { path: "Ideas/A.md", body: "v2", base_version: 1 })).isError).toBe(false);
    expect((await call("write_note", { path: "Ideas/A.md", body: "v3", base_version: 1 })).isError).toBe(true);
    expect((await call("write_note", { path: "../evil.md", body: "x" })).isError).toBe(true);
    expect((await call("write_note", { path: "Ideas/A.txt", body: "x" })).isError).toBe(true);
    expect((await call("list_notes", { folder: "Ideas" })).text).toContain("Ideas/A.md");
    expect((await call("list_notes", { folder: "Other" })).text).toMatch(/No notes/);
  });

  it("searches and finds backlinks", async () => {
    await call("write_note", { path: "A.md", body: "walking in the rain" });
    await call("write_note", { path: "B.md", body: "see [[A]]" });
    expect((await call("search_notes", { query: "rain" })).text).toContain("A.md");
    expect((await call("get_backlinks", { path: "A.md" })).text).toBe("B.md");
  });

  it("agent text shows up in the app as not hand-written", async () => {
    const { VaultSync } = await import("../vaultSync");
    const app = new VaultSync();
    await app.start();
    app.updateNote(app.createNote("Mine.md"), "my words", S(8), []);
    await app.flushNow();

    const { text } = await call("read_note", { path: "Mine.md" });
    const version = Number(text.match(/version: (\d+)/)![1]);
    await call("write_note", { path: "Mine.md", body: "my words, agent words", base_version: version });

    await app.refresh();
    const note = app.getSnapshot().notes["Mine.md"];
    expect(note.body).toBe("my words, agent words");
    expect(note.pasteRanges.length).toBeGreaterThan(0);
    const marked = note.pasteRanges.map((r) => note.body.slice(r.start, r.start + r.length)).join("");
    expect(marked).toContain("agent");
    expect(marked).not.toContain("my");
  });
});
