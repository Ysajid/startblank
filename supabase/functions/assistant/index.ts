// startblank assistant (Supabase Edge Function).
//
// The app calls https://<project>.supabase.co/functions/v1/assistant with
// the signed-in user's session (Authorization: Bearer <access token>) and a
// JSON body naming an action:
//
//   { action: "set_key", key }        save the user's Anthropic API key
//   { action: "delete_key" }          remove it
//   { action: "chat", history, turn } one message; answers as a stream of
//                                     server-sent events (see assistant.ts)
//
// Claude is called with the user's own key, decrypted only for the length
// of the request. The vault is read through the same owner-scoped store as
// the MCP server, and there is no write tool: the assistant never writes.

import Anthropic from "npm:@anthropic-ai/sdk@1.10.0";
import { createClient, type User } from "npm:@supabase/supabase-js@2";
import { storeFor } from "../_shared/vaultStore.ts";
import { runChat, systemPrompt, TOOLS, type AssistantEvent, type Profile, type Turn, type Usage } from "./assistant.ts";
import { KEY_PATTERN, keyHint, openKey, sealKey } from "./keys.ts";

const MODEL = "claude-opus-5-5";
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const secret = Deno.env.get("ASSISTANT_KEY_SECRET")!;
const db = createClient(url, serviceKey, { auth: { persistSession: false } });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

const fail = (message: string, status: number) => json({ error: message }, status);

async function userFor(req: Request): Promise<User | null> {
  const jwt = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/)?.[1];
  if (!jwt) return null;
  const { data, error } = await db.auth.getUser(jwt);
  return error ? null : data.user;
}

// Same reading as the app's src/lib/profile.ts.
function profileOf(user: User): Profile {
  const meta = user.user_metadata ?? {};
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const styles = Array.isArray(meta.writing_styles) ? meta.writing_styles : [];
  return {
    displayName: text(meta.display_name, 80),
    bio: text(meta.bio, 2000),
    styles: styles
      .filter((s: unknown): s is Record<string, unknown> => typeof s === "object" && s !== null)
      .map((s: Record<string, unknown>) => ({ name: text(s.name, 60), description: text(s.description, 600) }))
      .slice(0, 12),
  };
}

function parseTurn(value: unknown): Turn | null {
  if (!value || typeof value !== "object") return null;
  const t = value as Record<string, unknown>;
  const optStr = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (typeof t.text !== "string" || !t.text.trim()) return null;
  let note: Turn["note"];
  if (t.note !== undefined) {
    const n = t.note as Record<string, unknown> | null;
    if (!n || typeof n.path !== "string" || typeof n.body !== "string") return null;
    if (n.base !== undefined && typeof n.base !== "string") return null;
    note = { path: n.path, body: n.body, base: n.base as string | undefined };
  }
  return { text: t.text, note, selection: optStr(t.selection), goal: optStr(t.goal), style: optStr(t.style) };
}

async function setKey(user: User, key: unknown): Promise<Response> {
  if (typeof key !== "string" || !KEY_PATTERN.test(key.trim())) {
    return fail("That doesn't look like an Anthropic API key (it starts with sk-ant-).", 400);
  }
  const apiKey = key.trim();
  try {
    await new Anthropic({ apiKey }).models.list({ limit: 1 });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return fail("Anthropic didn't accept this key.", 400);
    }
    if (e instanceof Anthropic.APIError) return fail(`Couldn't check the key with Anthropic (${e.status}). Try again.`, 502);
    throw e;
  }
  const { error } = await db.from("assistant_keys").upsert({
    owner_id: user.id,
    ciphertext: await sealKey(secret, user.id, apiKey),
    key_hint: keyHint(apiKey),
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  return json({ hint: keyHint(apiKey) });
}

function friendly(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Anthropic rejected your API key. Replace it on your Profile page.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Your Anthropic key isn't allowed to use this model.";
  if (e instanceof Anthropic.RateLimitError) return "Your Anthropic account is rate limited right now. Try again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return `Anthropic refused the request: ${e.message}`;
  if (e instanceof Anthropic.APIError) return `Anthropic had a problem (${e.status ?? "network"}). Try again.`;
  return "Something went wrong. Try again.";
}

async function chat(req: Request, user: User, body: Record<string, unknown>): Promise<Response> {
  const turn = parseTurn(body.turn);
  const history = body.history;
  if (!turn || !Array.isArray(history)) return fail("Bad request.", 400);

  const { data: row, error } = await db.from("assistant_keys").select("ciphertext").eq("owner_id", user.id).maybeSingle();
  if (error) throw error;
  if (!row) return fail("Add your Anthropic API key on your Profile page to use the assistant.", 409);

  const client = new Anthropic({ apiKey: await openKey(secret, user.id, row.ciphertext) });
  const profile = profileOf(user);
  const system = systemPrompt(profile);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const emit = (e: AssistantEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          // The app went away; the abort signal stops the model call.
        }
      };
      try {
        await runChat({
          store: storeFor(db, user.id, "agent:assistant"),
          profile,
          history,
          turn,
          emit,
          async model(messages, onText) {
            for (let attempt = 0; ; attempt++) {
              const s = client.beta.messages.stream(
                {
                  model: MODEL,
                  max_tokens: 64000,
                  system: [{ type: "text", text: system }],
                  tools: TOOLS,
                  messages,
                  cache_control: { type: "ephemeral" },
                  output_config: { effort: "medium" },
                  betas: ["server-side-fallback-2026-07-01"],
                  fallbacks: "default",
                },
                { signal: req.signal }
              );
              s.on("text", onText);
              try {
                const message = await s.finalMessage();
                const u = message.usage;
                const usage: Usage = {
                  input: u.input_tokens,
                  output: u.output_tokens,
                  cacheRead: u.cache_read_input_tokens ?? 0,
                  cacheWrite: u.cache_creation_input_tokens ?? 0,
                };
                // Counts only, never content: for spotting where tokens go.
                console.log(JSON.stringify({ event: "assistant_usage", user: user.id, model: message.model, ...usage }));
                return { content: message.content, stop_reason: message.stop_reason, usage };
              } catch (e) {
                // A tool input that couldn't be parsed, or a dropped
                // connection: re-issue the turn. API errors go up.
                if (e instanceof Anthropic.APIError || req.signal.aborted || attempt >= 1) throw e;
              }
            }
          },
        });
      } catch (e) {
        if (!req.signal.aborted) {
          console.error(e);
          emit({ type: "error", message: friendly(e) });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail("Method not allowed", 405);

  const user = await userFor(req);
  if (!user) return fail("Sign in to use the assistant.", 401);
  if (user.is_anonymous) return fail("Guests can't use the assistant. Make an account first.", 403);

  if (Number(req.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES) {
    return fail("This conversation is too long. Start a new one.", 413);
  }
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Bad request.", 400);
  }

  try {
    switch (body.action) {
      case "set_key":
        return await setKey(user, body.key);
      case "delete_key": {
        const { error } = await db.from("assistant_keys").delete().eq("owner_id", user.id);
        if (error) throw error;
        return json({ ok: true });
      }
      case "chat":
        return await chat(req, user, body);
      default:
        return fail("Unknown action.", 400);
    }
  } catch (e) {
    console.error(e);
    return fail("Something went wrong. Try again.", 500);
  }
});
