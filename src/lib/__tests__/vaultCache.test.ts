import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { agentWrite, counters, db, folders, net, reset } from "./fakeVault";
import { MemoryCache } from "../vaultCache";

vi.mock("../vaultStorage", () => import("./fakeVault"));

beforeAll(() => {
  (globalThis as any).window = globalThis;
  (globalThis as any).navigator ??= { onLine: true };
});
beforeEach(reset);

const S = (k: number) => ({ keystrokes: k, edits: 0, pasteEvents: 0, pastedChars: 0 });

describe("the on-device copy", async () => {
  const { VaultSync } = await import("../vaultSync");

  async function session(cache: MemoryCache, fn: (v: InstanceType<typeof VaultSync>) => Promise<void> | void) {
    const v = new VaultSync(cache);
    await v.start();
    await fn(v);
    await v.persist();
    v.stop();
    return v;
  }

  it("reopens without downloading notes already opened", async () => {
    const cache = new MemoryCache();
    await session(cache, async (v) => {
      v.updateNote(v.createNote("A.md"), "alpha", S(5), []);
      await v.createFolder("Empty");
      await v.flushNow();
    });
    expect(cache.notes.get("A.md")!.body).toBe("alpha");

    const reads = counters.reads;
    const v = new VaultSync(cache);
    await v.start();
    expect(v.getSnapshot().notes["A.md"]).toMatchObject({ body: "alpha", loaded: true });
    expect(v.getSnapshot().folders).toContain("Empty");
    expect(counters.reads).toBe(reads);

    // …but a note changed elsewhere since is fetched and marked as such
    agentWrite("A.md", "alpha beta");
    await v.refresh();
    expect(v.getSnapshot().notes["A.md"].body).toBe("alpha beta");
    expect(v.getSnapshot().notes["A.md"].pasteRanges).toEqual([{ start: 5, length: 5 }]);
  });

  it("shows the vault offline and saves offline edits once back", async () => {
    const cache = new MemoryCache();
    await session(cache, async (v) => {
      v.updateNote(v.createNote("A.md"), "first", S(5), []);
      await v.flushNow();
    });

    // Offline: the server can't be reached, but the vault opens and edits stick.
    net.offline = true;
    const offline = new VaultSync(cache);
    await offline.start();
    expect(offline.getSnapshot().notes["A.md"].body).toBe("first");
    expect(offline.getSnapshot().status).toMatch(/offline|error/); // not "loading"
    offline.updateNote("A.md", "first, offline", S(14), []);
    const draft = offline.createNote("New.md");
    offline.updateNote(draft, "new", S(3), []);
    await offline.persist();
    offline.stop();
    net.offline = false;
    expect(db.get("A.md")!.body).toBe("first");

    // Tab closed and reopened online: the offline edits are saved.
    const back = new VaultSync(cache);
    await back.start();
    await back.flushNow();
    expect(db.get("A.md")!.body).toBe("first, offline");
    expect(db.get("New.md")!.body).toBe("new");
  });

  it("an offline edit to a note changed elsewhere becomes a conflict copy", async () => {
    const cache = new MemoryCache();
    await session(cache, async (v) => {
      v.updateNote(v.createNote("A.md"), "first", S(5), []);
      await v.flushNow();
    });
    cache.notes.set("A.md", { ...cache.notes.get("A.md")!, body: "mine", dirty: true });
    agentWrite("A.md", "theirs");
    const v = new VaultSync(cache);
    await v.start();
    await v.flushNow();
    expect(db.get("A.md")!.body).toBe("theirs");
    expect([...db.values()].some((n) => n.body === "mine")).toBe(true);
  });

  it("forgets everything on sign-out and follows deletes", async () => {
    const cache = new MemoryCache();
    const v = await session(cache, async (v) => {
      v.updateNote(v.createNote("A.md"), "a", S(1), []);
      v.updateNote(v.createNote("B.md"), "b", S(1), []);
      await v.flushNow();
      await v.deleteNote("B.md");
    });
    expect([...cache.notes.keys()]).toEqual(["A.md"]);
    await v.forgetDevice();
    expect(cache.notes.size).toBe(0);
    expect(folders.size).toBe(0);
  });
});

describe("the IndexedDB store", () => {
  it("writes, reads back, and deletes per account", async () => {
    // @ts-expect-error -- the package's exports map hides its types
    await import("fake-indexeddb/auto");
    const { openVaultCache } = await import("../vaultCache");
    const note = (path: string, body: string) => ({
      path, body, stats: S(1), pasteRanges: [], base: body, recordBase: null, version: 1, dirty: false, loaded: true,
    });
    const a = openVaultCache("user-a")!;
    expect(await a.load()).toBeNull();
    await a.write({ put: [note("A.md", "a"), note("B.md", "b")], remove: [], folders: ["F"] });
    await a.write({ put: [], remove: ["B.md"] });
    expect(await openVaultCache("user-b")!.load()).toBeNull();
    const again = await openVaultCache("user-a")!.load();
    expect(again!.notes.map((n) => n.path)).toEqual(["A.md"]);
    expect(again!.folders).toEqual(["F"]);
    await a.clear();
    expect(await openVaultCache("user-a")!.load()).toBeNull();
  });
});
