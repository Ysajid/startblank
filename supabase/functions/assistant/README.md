# assistant — the in-app thinking partner

The **Assist** panel beside a note talks to this function. The assistant
reads the user's vault, asks questions, and suggests changes. **It never
writes.** It has only the read tools from `vault-mcp` (`list_notes`,
`read_note`, `search_notes`, `get_backlinks`), plus `suggest_change`, which
shows a card in the app pointing at a passage. Nothing is applied to the
note.

Each user brings their own API key for an AI platform (added on the
Profile page), one key per platform, and picks the one Mirror uses. The
platforms are in `providers.ts`:

- **Anthropic**: Claude Opus 5.5 (`claude-opus-5-5`) at medium effort,
  through the Anthropic SDK, with prompt caching and server-side refusal
  fallback (`fallbacks: "default"`).
- **OpenAI, Google Gemini, OpenRouter, OpenCode Zen**, and **any other
  OpenAI-compatible endpoint** (an HTTPS base URL the user gives): through
  the Chat Completions API, streamed, with a model id the user picks
  (suggested from the platform's `/models` list).

The function checks a key with the platform (for Chat Completions
platforms, with a one-line request to the chosen model), encrypts it with
AES-GCM under `ASSISTANT_KEY_SECRET`, and stores it in `assistant_keys`.
The app can only read back the last four characters. Usage is billed to
the user's own account on that platform. Guests can't use it.

The chat history stays in Anthropic's message format whatever the
platform, and `providers.ts` translates it at the edge, so a chat
continues when the user switches platforms. Gemini's thought signatures
are carried on tool calls (`extra_content`) and stripped before a request
to Anthropic.

## Setup

1. Run `supabase/assistant.sql` in the SQL editor (after `vault.sql` and
   `guests.sql`). Run it again after updating: it upgrades the earlier
   one-key table in place, keeping saved Anthropic keys.
2. Set the encryption secret (32 random bytes, base64). Keep it safe: if it
   changes, every saved key stops decrypting and users must add theirs
   again.

   ```sh
   supabase secrets set ASSISTANT_KEY_SECRET="$(openssl rand -base64 32)"
   ```

3. Deploy the function with the gateway's JWT check **off**. That check
   is the legacy one and rejects sessions signed with the project's
   asymmetric (ES256) keys. The function checks every request itself
   with `auth.getUser()` before doing anything:

   ```sh
   supabase functions deploy assistant --no-verify-jwt
   ```

   It imports `../_shared/vaultStore.ts` and `../vault-mcp/mcp.ts`, which
   the CLI bundles. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are
   provided by Supabase.

## Protocol

`POST` with `Authorization: Bearer <session access token>` and a JSON body:

- `{ action: "set_key", provider, key, model?, baseUrl? }` returns
  `{ hint }` and makes that platform the one in use, or `400` if the
  platform rejects the key or model.
- `{ action: "use_provider", provider }` switches to another saved key.
- `{ action: "delete_key", provider }`; if it was in use, the most recent
  other key takes over.
- `{ action: "models", provider, key?, baseUrl? }` returns `{ models }`,
  the platform's model ids (empty if it won't list them). Without `key`,
  the saved one is used.
- `{ action: "chat", history, turn }` returns a stream of server-sent
  events, one JSON object each: `text`, `tool` (a status line like
  "Reading Cities"), `suggestion`, `error`, and finally `done` with the
  messages to append to `history` for the next turn. The app keeps the
  history in memory, and nothing about the chat is stored on the server.

## Notes

- The logic is in `assistant.ts`, `providers.ts` and `keys.ts`, which have
  no Deno runtime imports. They are tested from the app in
  `src/lib/__tests__/assistant.test.ts` and `providers.test.ts`, and the app's `tsc` typechecks
  them against `@anthropic-ai/sdk@1.10.0` (a dev dependency mapped from the
  `npm:` specifier in `tsconfig.json`). Keep that version in step with the
  import in `index.ts` and `assistant.ts`.
- The open note is sent with a message only when it changed since the
  assistant last saw it, so unsaved edits are included and a long chat
  doesn't resend the note every time. Anthropic requests use prompt caching; other platforms cache as they do on their own.
