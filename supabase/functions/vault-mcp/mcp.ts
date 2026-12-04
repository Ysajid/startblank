// The MCP server over a startblank vault: JSON-RPC over Streamable HTTP
// (stateless — every request stands alone), with a handful of tools for
// reading and writing notes. Storage comes in through `VaultStore`, so this
// file has no Deno or Supabase imports and is tested with the app's tests.
//
// Agents never touch a note's hand-writing record: a write changes the
// text only, so the app sees exactly what the agent added and marks it as
// not written by hand (src/lib/noteFile.ts).

export interface NoteInfo {
  path: string;
  version: number;
  updated_at: string;
  updated_by: string;
}

export interface VaultStore {
  list(): Promise<NoteInfo[]>;
  read(path: string): Promise<{ body: string; version: number; updated_by: string } | null>;
  search(query: string, limit: number): Promise<{ path: string; body: string }[]>;
  // Notes whose [[links]] name any of `targets` (lower-cased, no .md).
  backlinks(targets: string[]): Promise<string[]>;
  // Creates the note (baseVersion null: only if it doesn't exist) or
  // replaces its text (only if still at baseVersion), recording the
  // revision. Returns the new version, or null if refused.
  write(path: string, body: string, baseVersion: number | null): Promise<number | null>;
}

export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_BYTES = 5 * 1024 * 1024;

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string } };

export class ToolError extends Error {}

export const TOOLS = [
  {
    name: "list_notes",
    description:
      "List the notes in the user's startblank vault (paths like 'Ideas/On walking.md'), with version and who last edited each. Optionally only those inside a folder.",
    inputSchema: {
      type: "object",
      properties: { folder: { type: "string", description: "Folder path, e.g. 'Ideas'. Omit for the whole vault." } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_note",
    description:
      "Read a note's Markdown text and its current version. Pass the version to write_note when changing it. Notes link to each other with [[Note]] or [[Folder/Note]].",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Note path, e.g. 'Ideas/On walking.md'." } },
      required: ["path"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_notes",
    description: "Full-text search across the vault. Returns matching note paths with a short excerpt.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20." },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_backlinks",
    description: "List the notes that link to a note with [[...]].",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "write_note",
    description:
      "Create a note, or replace a note's whole Markdown text. To change an existing note, read it first and pass its version as base_version; the write is refused if the note changed since. Omit base_version to create a new note (refused if one exists). Text you write is shown to the user as not written by them.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Note path ending in .md, e.g. 'Ideas/On walking.md'." },
        body: { type: "string", description: "The note's full Markdown text." },
        base_version: { type: "integer", description: "The version read_note returned. Omit to create." },
      },
      required: ["path", "body"],
    },
    annotations: { destructiveHint: false, idempotentHint: false },
  },
];

function str(args: Record<string, unknown>, key: string, required = true): string | undefined {
  const value = args[key];
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") throw new ToolError(`'${key}' must be a string.`);
  return value;
}

// Vault paths: segments not empty, not starting with a dot, no backslashes
// or control characters, ending in .md (the notes table checks the same).
export function checkPath(path: string): string {
  const p = path.trim().replace(/^\/+/, "");
  const segmentOk = (s: string) => s.length > 0 && !s.startsWith(".") && !/[\\\u0000-\u001f\u007f]/.test(s);
  if (!/\.md$/i.test(p) || p.length > 1024 || !p.split("/").every(segmentOk)) {
    throw new ToolError(`'${path}' isn't a valid note path. Use something like 'Folder/Note title.md'.`);
  }
  return p;
}

function linkKeys(path: string): string[] {
  const noExt = path.replace(/\.md$/i, "").toLowerCase();
  return [noExt, noExt.slice(noExt.lastIndexOf("/") + 1)];
}

function excerpt(body: string, query: string): string {
  const words = query.toLowerCase().split(/[\s\p{P}]+/u).filter(Boolean);
  const lower = body.toLowerCase();
  const found = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const at = found.length > 0 ? Math.min(...found) : 0;
  const start = Math.max(0, at - 60);
  const text = body.slice(start, start + 200).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + text + (start + 200 < body.length ? "…" : "");
}

export async function callTool(store: VaultStore, name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "list_notes": {
      const folder = str(args, "folder", false)?.trim().replace(/^\/+|\/+$/g, "");
      const notes = (await store.list()).filter((n) => !folder || n.path.startsWith(`${folder}/`));
      if (notes.length === 0) return folder ? `No notes in '${folder}'.` : "The vault is empty.";
      return notes.map((n) => `${n.path}  (v${n.version}, ${n.updated_by}, ${n.updated_at})`).join("\n");
    }
    case "read_note": {
      const path = checkPath(str(args, "path")!);
      const note = await store.read(path);
      if (!note) throw new ToolError(`No note at '${path}'.`);
      return `path: ${path}\nversion: ${note.version}\nlast edited by: ${note.updated_by}\n---\n${note.body}`;
    }
    case "search_notes": {
      const query = str(args, "query")!.trim();
      if (!query) throw new ToolError("'query' is empty.");
      const limit = typeof args.limit === "number" ? Math.min(50, Math.max(1, Math.floor(args.limit))) : 20;
      const hits = await store.search(query, limit);
      if (hits.length === 0) return "No matches.";
      return hits.map((h) => `${h.path}\n  ${excerpt(h.body, query)}`).join("\n");
    }
    case "get_backlinks": {
      const path = checkPath(str(args, "path")!);
      const paths = (await store.backlinks(linkKeys(path))).filter((p) => p !== path);
      return paths.length === 0 ? `Nothing links to '${path}'.` : paths.join("\n");
    }
    case "write_note": {
      const path = checkPath(str(args, "path")!);
      const body = str(args, "body")!.replace(/\r\n/g, "\n");
      if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) throw new ToolError("The note is too long (5 MB at most).");
      const base = args.base_version;
      if (base !== undefined && (typeof base !== "number" || !Number.isInteger(base))) {
        throw new ToolError("'base_version' must be an integer.");
      }
      const version = await store.write(path, body, base ?? null);
      if (version === null) {
        throw new ToolError(
          base === undefined
            ? `A note already exists at '${path}'. Read it and pass its version as base_version to replace it.`
            : `'${path}' has changed since version ${base} (or doesn't exist). Read it again and redo your change.`
        );
      }
      return `Saved '${path}' (version ${version}).`;
    }
    default:
      throw new ToolError(`Unknown tool '${name}'.`);
  }
}

async function handle(store: VaultStore, req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;
  const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

  // Notifications get no response.
  if (req.id === undefined) return null;

  switch (req.method) {
    case "initialize": {
      const asked = req.params?.protocolVersion;
      return ok({
        protocolVersion: typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "startblank-vault", version: "0.1.0" },
        instructions:
          "This is the user's startblank vault: hand-written Markdown notes linked with [[wikilinks]]. Read before you write, keep the user's words unless asked to change them, and pass base_version when replacing a note.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const name = req.params?.name;
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      if (typeof name !== "string") return err(-32602, "Missing tool name.");
      try {
        return ok({ content: [{ type: "text", text: await callTool(store, name, args) }] });
      } catch (e) {
        if (e instanceof ToolError) return ok({ content: [{ type: "text", text: e.message }], isError: true });
        throw e;
      }
    }
    default:
      return err(-32601, `Method not found: ${req.method}`);
  }
}

// One HTTP POST body (a request, a notification, or a batch) in, the
// response body out (null: nothing to send back, reply 202).
export async function handleBody(store: VaultStore, body: unknown): Promise<unknown> {
  const one = async (msg: unknown) => {
    if (!msg || typeof msg !== "object" || (msg as JsonRpcRequest).jsonrpc !== "2.0" || typeof (msg as JsonRpcRequest).method !== "string") {
      // A response from the client, or junk: nothing to answer.
      return (msg as JsonRpcRequest)?.id !== undefined && typeof (msg as JsonRpcRequest)?.method !== "string"
        ? null
        : { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request." } };
    }
    try {
      return await handle(store, msg as JsonRpcRequest);
    } catch (e) {
      console.error(e);
      return { jsonrpc: "2.0", id: (msg as JsonRpcRequest).id ?? null, error: { code: -32603, message: "Internal error." } };
    }
  };
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(one))).filter((r) => r !== null);
    return out.length > 0 ? out : null;
  }
  return one(body);
}
