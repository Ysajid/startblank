// startblank assistant (Supabase Edge Function).
//
// The app calls https://<project>.supabase.co/functions/v1/assistant with
// the signed-in user's session (Authorization: Bearer <access token>) and a
// JSON body naming an action:
//
//   { action: "set_key", provider, key, model?, baseUrl? }
//                                     check and save the user's key for an
//                                     AI platform, and use that platform
//   { action: "use_provider", provider }   switch to another saved key
//   { action: "delete_key", provider }     remove a key
//   { action: "models", provider, key?, baseUrl? }
//                                     the platform's model ids, for picking
//   { action: "chat", history, turn } one message; answers as a stream of
//                                     server-sent events (see assistant.ts)
//
// The model is called with the user's own key for the platform they chose
// (providers.ts), decrypted only for the length of the request. The vault is read through the same owner-scoped store as
// the MCP server, and there is no write tool: the assistant never writes.

import Anthropic from "npm:@anthropic-ai/sdk@1.10.0";
import { createClient, type User } from "npm:@supabase/supabase-js@2";
import { storeFor } from "../_shared/vaultStore.ts";
import { runChat, systemPrompt, TOOLS, type AssistantEvent, type ModelTurn, type Profile, type Turn, type Usage } from "./assistant.ts";
import { keyHint, openKey, sealKey } from "./keys.ts";
import {
  ANTHROPIC_MODEL,
  chatCompletionsTurn,
  checkEndpoint,
  forAnthropic,
  listModels,
  MAX_MODEL_CHARS,
  normalizeBaseUrl,
  ProviderError,
  providerById,
  type ChatEndpoint,
  type Provider,
} from "./providers.ts";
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

interface KeyRow {
  provider: string;
  ciphertext: string;
  model: string | null;
  base_url: string | null;
}

// The provider, model and endpoint a request names, checked.
function endpointFor(
  body: Record<string, unknown>,
  saved?: KeyRow | null
): { provider: Provider; model: string | null; baseUrl: string | null } | string {
  const provider = providerById(body.provider);
  if (!provider) return "Pick an AI platform.";
  let model: string | null = null;
  if (provider.id !== "anthropic" && body.model !== undefined) {
    model = typeof body.model === "string" ? body.model.trim() : "";
    if (!model || model.length > MAX_MODEL_CHARS || /\s/.test(model)) return "Enter the model to use, e.g. " + provider.modelExample + ".";
  }
  let baseUrl = provider.baseUrl ?? null;
  if (provider.id === "custom") {
    const raw = typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl : saved?.base_url;
    baseUrl = raw ? normalizeBaseUrl(raw) : null;
    if (!baseUrl) return "Enter the endpoint's base URL, starting with https:// (e.g. https://api.groq.com/openai/v1).";
  }
  return { provider, model, baseUrl };
}

async function savedKey(user: User, provider: string): Promise<KeyRow | null> {
  const { data, error } = await db
    .from("assistant_keys")
    .select("provider, ciphertext, model, base_url")
    .eq("owner_id", user.id)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Makes one saved key the one Mirror uses.
async function activate(user: User, provider: string) {
  const off = await db.from("assistant_keys").update({ active: false }).eq("owner_id", user.id).neq("provider", provider);
  if (off.error) throw off.error;
  const on = await db.from("assistant_keys").update({ active: true }).eq("owner_id", user.id).eq("provider", provider);
  if (on.error) throw on.error;
}

async function setKey(user: User, body: Record<string, unknown>): Promise<Response> {
  const target = endpointFor({ ...body, model: body.model ?? "" });
  if (typeof target === "string") return fail(target, 400);
  const { provider, model, baseUrl } = target;
  const key = typeof body.key === "string" ? body.key.trim() : "";
  if (!provider.keyPattern.test(key)) {
    return fail(`That doesn't look like ${provider.name === "Anthropic" ? "an" : "a"} ${provider.name} API key.`, 400);
  }

  if (provider.id === "anthropic") {
    try {
      await new Anthropic({ apiKey: key }).models.list({ limit: 1 });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
        return fail("Anthropic didn't accept this key.", 400);
      }
      if (e instanceof Anthropic.APIError) return fail(`Couldn't check the key with Anthropic (${e.status}). Try again.`, 502);
      throw e;
    }
  } else {
    try {
      await checkEndpoint({ baseUrl: baseUrl!, apiKey: key, model: model! });
    } catch (e) {
      if (e instanceof ProviderError) {
        if (e.status === 401 || e.status === 403) return fail(`${provider.name} didn't accept this key.`, 400);
        if (e.status === 400 || e.status === 404) return fail(`${provider.name} refused the model “${model}”: ${e.message}`, 400);
        return fail(`Couldn't check the key with ${provider.name} (${e.status}): ${e.message}`, 502);
      }
      return fail(`Couldn't reach ${provider.name}${provider.id === "custom" ? ` at ${baseUrl}` : ""}.`, 502);
    }
  }

  const { error } = await db.from("assistant_keys").upsert({
    owner_id: user.id,
    provider: provider.id,
    ciphertext: await sealKey(secret, user.id, key),
    key_hint: keyHint(key),
    model,
    base_url: provider.id === "custom" ? baseUrl : null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  await activate(user, provider.id);
  return json({ hint: keyHint(key) });
}

async function useProvider(user: User, body: Record<string, unknown>): Promise<Response> {
  const provider = providerById(body.provider);
  if (!provider || !(await savedKey(user, provider.id))) return fail("Add a key for that platform first.", 400);
  await activate(user, provider.id);
  return json({ ok: true });
}

async function deleteKey(user: User, body: Record<string, unknown>): Promise<Response> {
  const provider = providerById(body.provider);
  if (!provider) return fail("Pick an AI platform.", 400);
  const { error } = await db.from("assistant_keys").delete().eq("owner_id", user.id).eq("provider", provider.id);
  if (error) throw error;
  // If that was the key in use, fall back to the most recent other one.
  const { data: rest, error: e2 } = await db
    .from("assistant_keys")
    .select("provider, active")
    .eq("owner_id", user.id)
    .order("updated_at", { ascending: false });
  if (e2) throw e2;
  if (rest.length > 0 && !rest.some((r) => r.active)) await activate(user, rest[0].provider);
  return json({ ok: true });
}

// Model ids to suggest: with the key being added, or the saved one.
async function models(user: User, body: Record<string, unknown>): Promise<Response> {
  const saved = typeof body.provider === "string" ? await savedKey(user, body.provider) : null;
  const target = endpointFor({ ...body, model: undefined }, saved);
  if (typeof target === "string") return fail(target, 400);
  if (target.provider.id === "anthropic") return json({ models: [ANTHROPIC_MODEL] });
  const typed = typeof body.key === "string" ? body.key.trim() : "";
  const apiKey = typed || (saved ? await openKey(secret, user.id, saved.ciphertext) : "");
  if (!apiKey) return json({ models: [] });
  try {
    return json({ models: await listModels(target.baseUrl!, apiKey) });
  } catch {
    // Suggestions only: the user can still type a model id.
    return json({ models: [] });
  }
}

function friendly(e: unknown, provider: Provider): string {
  const name = provider.name;
  if (e instanceof Anthropic.AuthenticationError) return "Anthropic rejected your API key. Replace it on your Profile page.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Your Anthropic key isn't allowed to use this model.";
  if (e instanceof Anthropic.RateLimitError) return "Your Anthropic account is rate limited right now. Try again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return `Anthropic refused the request: ${e.message}`;
  if (e instanceof Anthropic.APIError) return `Anthropic had a problem (${e.status ?? "network"}). Try again.`;
  if (e instanceof ProviderError) {
    if (e.status === 401) return `${name} rejected your API key. Replace it on your Profile page.`;
    if (e.status === 402) return `Your ${name} account is out of credit.`;
    if (e.status === 403) return `Your ${name} key isn't allowed to use this model.`;
    if (e.status === 429) return `Your ${name} account is rate limited right now. Try again in a minute.`;
    if (e.status === 400 || e.status === 404 || e.status === 422) return `${name} refused the request: ${e.message}`;
    return `${name} had a problem (${e.status}). Try again.`;
  }
  if (e instanceof TypeError) return `Couldn't reach ${name}. Try again.`;
  return "Something went wrong. Try again.";
}

// One model call to Claude, streamed.
function anthropicTurn(client: Anthropic, system: string, signal: AbortSignal, userId: string): ModelTurn {
  return async (messages, onText) => {
    for (let attempt = 0; ; attempt++) {
      const s = client.beta.messages.stream(
        {
          model: ANTHROPIC_MODEL,
          max_tokens: 64000,
          system: [{ type: "text", text: system }],
          tools: TOOLS,
          messages: forAnthropic(messages),
          cache_control: { type: "ephemeral" },
          output_config: { effort: "medium" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal }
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
        console.log(JSON.stringify({ event: "assistant_usage", user: userId, model: message.model, ...usage }));
        return { content: message.content, stop_reason: message.stop_reason, usage };
      } catch (e) {
        // A tool input that couldn't be parsed, or a dropped
        // connection: re-issue the turn. API errors go up.
        if (e instanceof Anthropic.APIError || signal.aborted || attempt >= 1) throw e;
      }
    }
  };
}

async function chat(req: Request, user: User, body: Record<string, unknown>): Promise<Response> {
  const turn = parseTurn(body.turn);
  const history = body.history;
  if (!turn || !Array.isArray(history)) return fail("Bad request.", 400);

  // The key in use; the latest saved one if none is marked.
  const { data: rows, error } = await db
    .from("assistant_keys")
    .select("provider, ciphertext, model, base_url, active")
    .eq("owner_id", user.id)
    .order("active", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = rows[0];
  if (!row) return fail("Add an API key on your Profile page to use the assistant.", 409);
  const provider = providerById(row.provider);
  if (!provider) return fail("Your saved AI platform isn't available any more. Choose another on your Profile page.", 409);

  const apiKey = await openKey(secret, user.id, row.ciphertext);
  const profile = profileOf(user);
  const system = systemPrompt(profile);

  let model: ModelTurn;
  if (provider.id === "anthropic") {
    const client = new Anthropic({ apiKey });
    model = anthropicTurn(client, system, req.signal, user.id);
  } else {
    const endpoint: ChatEndpoint = { baseUrl: row.base_url ?? provider.baseUrl ?? "", apiKey, model: row.model ?? "" };
    if (!endpoint.baseUrl || !endpoint.model) {
      return fail(`Your ${provider.name} key has no model or endpoint. Save it again on your Profile page.`, 409);
    }
    const turn = chatCompletionsTurn({ endpoint, system, tools: TOOLS, signal: req.signal });
    model = async (messages, onText) => {
      const message = await turn(messages, onText);
      if (message.usage) {
        console.log(JSON.stringify({ event: "assistant_usage", user: user.id, provider: provider.id, model: endpoint.model, ...message.usage }));
      }
      return message;
    };
  }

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
          model,
        });
      } catch (e) {
        if (!req.signal.aborted) {
          console.error(e);
          emit({ type: "error", message: friendly(e, provider) });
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
        return await setKey(user, body);
      case "use_provider":
        return await useProvider(user, body);
      case "delete_key":
        return await deleteKey(user, body);
      case "models":
        return await models(user, body);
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
