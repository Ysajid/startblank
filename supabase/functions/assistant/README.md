# assistant — the in-app thinking partner

The **Assist** panel beside a note talks to this function. The assistant
reads the user's vault, asks questions, and suggests changes. **It never
writes.** It has only the read tools from `vault-mcp` (`list_notes`,
`read_note`, `search_notes`, `get_backlinks`), plus `suggest_change`, which
shows a card in the app pointing at a passage. Nothing is applied to the
note.

Each user brings their own Anthropic API key (added on the Profile page).
The function checks the key with Anthropic, encrypts it with AES-GCM under
`ASSISTANT_KEY_SECRET`, and stores it in `assistant_keys`. The app can only
read back the last four characters. Usage is billed to the user's own
Anthropic account.

Model: Claude Opus 5.5 (`claude-opus-5-5`) at medium effort, streamed, with
server-side refusal fallback (`fallbacks: "default"`). Guests can't use it.

## Setup

1. Run `supabase/assistant.sql` in the SQL editor (after `vault.sql` and
   `guests.sql`).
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

- `{ action: "set_key", key }` returns `{ hint }`, or `400` if Anthropic
  rejects the key.
- `{ action: "delete_key" }`
- `{ action: "chat", history, turn }` returns a stream of server-sent
  events, one JSON object each: `text`, `tool` (a status line like
  "Reading Cities"), `suggestion`, `error`, and finally `done` with the
  messages to append to `history` for the next turn. The app keeps the
  history in memory, and nothing about the chat is stored on the server.

## Notes

- The logic is in `assistant.ts` and `keys.ts`, which have no Deno runtime
  imports. They are tested from the app in
  `src/lib/__tests__/assistant.test.ts`, and the app's `tsc` typechecks
  them against `@anthropic-ai/sdk@1.10.0` (a dev dependency mapped from the
  `npm:` specifier in `tsconfig.json`). Keep that version in step with the
  import in `index.ts` and `assistant.ts`.
- The open note is sent with a message only when it changed since the
  assistant last saw it, so unsaved edits are included and a long chat
  doesn't resend the note every time. Requests use prompt caching.
