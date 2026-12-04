// startblank vault MCP server (Supabase Edge Function).
//
// An agent connects to https://<project>.supabase.co/functions/v1/vault-mcp
// with "Authorization: Bearer <token>", a token the user made on their
// Profile page. The token says whose vault it is and which agent it is;
// every query below is limited to that owner, and every write is recorded
// as "agent:<name>". Deploy with JWT verification off (the token isn't a
// Supabase JWT): see README.md.

import { createClient } from "npm:@supabase/supabase-js@2";
import { handleBody } from "./mcp.ts";
import { storeFor } from "../_shared/vaultStore.ts";

const url = Deno.env.get("SUPABASE_URL")!;
// The service role bypasses row-level security, so this file scopes every
// query to the token's owner itself.
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, serviceKey, { auth: { persistSession: false } });

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function agentFor(req: Request): Promise<{ ownerId: string; author: string } | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(sbv_[A-Za-z0-9_-]{20,})$/)?.[1];
  if (!token) return null;
  const { data } = await db
    .from("agent_tokens")
    .select("id, owner_id, name")
    .eq("token_hash", await sha256Hex(token))
    .maybeSingle();
  if (!data) return null;
  // Not awaited: when a token was last used is a nicety.
  db.from("agent_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", data.id).then(() => {});
  return { ownerId: data.owner_id, author: `agent:${data.name}` };
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, mcp-protocol-version, mcp-session-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", ...extra },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  // Stateless server: no server-to-client stream, no sessions to end.
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { ...cors, Allow: "POST" } });

  const agent = await agentFor(req);
  if (!agent) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or unknown token." } }, 401, {
      "WWW-Authenticate": 'Bearer realm="startblank"',
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } }, 400);
  }

  const out = await handleBody(storeFor(db, agent.ownerId, agent.author), body);
  return out === null ? new Response(null, { status: 202, headers: cors }) : json(out);
});
