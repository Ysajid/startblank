import { supabase } from "./supabase";

// Tokens that let an agent (Claude, another AI tool) read and write this
// vault through the MCP server in supabase/functions/vault-mcp. Only a
// hash is stored; the token is shown once, when it's made.

export interface AgentToken {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;

export function mcpUrl(): string {
  return `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/vault-mcp`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `sbv_${b64}`;
}

export async function listAgentTokens(): Promise<AgentToken[]> {
  const { data, error } = await supabase
    .from("agent_tokens")
    .select("id, name, created_at, last_used_at")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

// Returns the token itself — the only time it's available.
export async function createAgentToken(name: string): Promise<{ token: string; row: AgentToken }> {
  const clean = name.trim();
  if (!AGENT_NAME.test(clean)) throw new Error("Use letters, numbers, spaces, - or _ (up to 40).");
  const token = newToken();
  const { data, error } = await supabase
    .from("agent_tokens")
    .insert({ name: clean, token_hash: await sha256Hex(token) })
    .select("id, name, created_at, last_used_at")
    .single();
  if (error) throw new Error(error.message);
  return { token, row: data };
}

export async function revokeAgentToken(id: string): Promise<void> {
  const { error } = await supabase.from("agent_tokens").delete().eq("id", id);
  if (error) throw new Error(error.message);
}
