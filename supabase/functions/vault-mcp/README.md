# vault-mcp — the vault's MCP server

Lets an AI agent (Claude, or any MCP client) read and write a user's
startblank vault. Each agent uses a token the user makes on their Profile
page ("Agent access"); its edits are recorded as `agent:<name>` and its
text is marked in the app as not hand-written.

Tools: `list_notes`, `read_note`, `search_notes`, `get_backlinks`,
`write_note` (create, or replace with `base_version`; refused if the note
changed since). No deleting or moving yet.

## Setup

1. Run `supabase/agents.sql` in the SQL editor (after `vault.sql` and
   `guests.sql`).
2. Deploy this function with JWT verification **off**. Agents send their
   own token, not a Supabase session:

   ```sh
   supabase functions deploy vault-mcp --no-verify-jwt
   ```

   It imports `../_shared/vaultStore.ts` (the owner-scoped queries, shared
   with the `assistant` function), which the CLI bundles. `SUPABASE_URL`
   and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase.

## Connecting an agent

URL: `https://<project-ref>.supabase.co/functions/v1/vault-mcp`, with the
header `Authorization: Bearer <token>`. For example, in Claude Code:

```sh
claude mcp add --transport http startblank \
  https://<project-ref>.supabase.co/functions/v1/vault-mcp \
  --header "Authorization: Bearer sbv_…"
```

## Notes

- The function uses the service role, which bypasses row-level security;
  every query in `_shared/vaultStore.ts` is filtered to the token's owner
  instead.
- Protocol logic is in `mcp.ts` (no Deno imports) and is tested from the
  app: `src/lib/__tests__/vaultMcp.test.ts`.
