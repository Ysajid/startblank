import type { PasteRange } from "./provenance";
import type { WritingStats } from "../types";

// A copy of the vault kept on this device (IndexedDB), so the vault opens
// instantly and works offline, notes already opened aren't downloaded
// again, and edits made offline survive closing the tab. The server stays
// the source of truth: on start the cached copy is shown at once, then the
// usual sync checks it against the server's versions.
//
// One database per account, removed when the account signs out.

export interface CachedNote {
  path: string;
  body: string;
  stats: WritingStats;
  pasteRanges: PasteRange[];
  imported?: boolean;
  base: string | null;
  recordBase: string | null;
  version: number | null;
  dirty: boolean;
  loaded: boolean;
}

export interface CachedVault {
  notes: CachedNote[];
  folders: string[];
}

export interface VaultCache {
  load(): Promise<CachedVault | null>;
  write(changes: { put: CachedNote[]; remove: string[]; folders?: string[] }): Promise<void>;
  clear(): Promise<void>;
}

const NOTES = "notes";
const META = "meta";

function dbName(userId: string) {
  return `startblank-vault:${userId}`;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

class IndexedDbCache implements VaultCache {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private userId: string) {}

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      const req = indexedDB.open(dbName(this.userId), 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(NOTES, { keyPath: "path" });
        req.result.createObjectStore(META);
      };
      this.db = request(req).then((db) => {
        // Another tab deleting the database (signing out) shouldn't wait on us.
        db.onversionchange = () => {
          db.close();
          this.db = null;
        };
        return db;
      });
      this.db.catch(() => (this.db = null));
    }
    return this.db;
  }

  async load(): Promise<CachedVault | null> {
    const db = await this.open();
    const tx = db.transaction([NOTES, META], "readonly");
    const [notes, folders] = await Promise.all([
      request(tx.objectStore(NOTES).getAll() as IDBRequest<CachedNote[]>),
      request(tx.objectStore(META).get("folders") as IDBRequest<string[] | undefined>),
    ]);
    if (notes.length === 0 && !folders) return null;
    return { notes, folders: folders ?? [] };
  }

  async write({ put, remove, folders }: { put: CachedNote[]; remove: string[]; folders?: string[] }) {
    const db = await this.open();
    const tx = db.transaction([NOTES, META], "readwrite");
    const notes = tx.objectStore(NOTES);
    for (const path of remove) notes.delete(path);
    for (const note of put) notes.put(note);
    if (folders) tx.objectStore(META).put(folders, "folders");
    await done(tx);
  }

  async clear() {
    const db = await this.db?.catch(() => null);
    db?.close();
    this.db = null;
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(dbName(this.userId));
      // Resolve even if blocked or failing: signing out must not hang on it.
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
}

// No IndexedDB (private modes in some browsers, tests): no cache.
export function openVaultCache(userId: string): VaultCache | null {
  try {
    if (typeof indexedDB === "undefined") return null;
    return new IndexedDbCache(userId);
  } catch {
    return null;
  }
}

// For tests.
export class MemoryCache implements VaultCache {
  notes = new Map<string, CachedNote>();
  folders: string[] | null = null;

  async load() {
    if (this.notes.size === 0 && !this.folders) return null;
    return { notes: structuredClone([...this.notes.values()]), folders: [...(this.folders ?? [])] };
  }

  async write({ put, remove, folders }: { put: CachedNote[]; remove: string[]; folders?: string[] }) {
    for (const path of remove) this.notes.delete(path);
    for (const note of put) this.notes.set(note.path, structuredClone(note));
    if (folders) this.folders = [...folders];
  }

  async clear() {
    this.notes.clear();
    this.folders = null;
  }
}
