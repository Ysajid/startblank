// The vault as the Edge Functions see it: every query scoped to one owner.
// They use the service role, which bypasses row-level security, so the
// owner filter on each query below is what keeps users apart.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { NoteInfo, VaultStore } from "../vault-mcp/mcp.ts";

export function storeFor(db: SupabaseClient, ownerId: string, author: string): VaultStore {
  const notes = () => db.from("notes");
  return {
    async list() {
      const out: NoteInfo[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await notes()
          .select("path, version, updated_at, updated_by")
          .eq("owner_id", ownerId)
          .order("path")
          .range(from, from + 999);
        if (error) throw error;
        out.push(...data.map((n) => ({ ...n, version: Number(n.version) })));
        if (data.length < 1000 || out.length >= 10000) return out;
      }
    },

    async read(path) {
      const { data, error } = await notes()
        .select("body, version, updated_by")
        .eq("owner_id", ownerId)
        .eq("path", path)
        .maybeSingle();
      if (error) throw error;
      return data && { ...data, version: Number(data.version) };
    },

    async search(query, limit) {
      const { data, error } = await notes()
        .select("path, body")
        .eq("owner_id", ownerId)
        .textSearch("search", query, { config: "simple", type: "websearch" })
        .limit(limit);
      if (error) throw error;
      return data;
    },

    async backlinks(targets) {
      const { data, error } = await notes()
        .select("path")
        .eq("owner_id", ownerId)
        .overlaps("links", targets)
        .order("title");
      if (error) throw error;
      return data.map((n) => n.path);
    },

    async write(path, body, baseVersion) {
      let row: { id: string; version: number } | null;
      if (baseVersion === null) {
        const { data, error } = await notes()
          .insert({ owner_id: ownerId, path, body, updated_by: author })
          .select("id, version")
          .maybeSingle();
        if (error?.code === "23505") return null; // already exists
        if (error?.code === "23514") throw new Error(`invalid path ${path}`);
        if (error) throw error;
        row = data;
      } else {
        // The record is left as the app last saved it, so the app can tell
        // what the agent changed.
        const { data, error } = await notes()
          .update({ body, version: baseVersion + 1, updated_by: author, updated_at: new Date().toISOString() })
          .eq("owner_id", ownerId)
          .eq("path", path)
          .eq("version", baseVersion)
          .select("id, version")
          .maybeSingle();
        if (error) throw error;
        row = data;
      }
      if (!row) return null;
      const version = Number(row.version);
      await db.from("note_revisions").insert({ note_id: row.id, owner_id: ownerId, version, body, author });
      return version;
    },
  };
}
