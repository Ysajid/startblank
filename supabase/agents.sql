-- startblank: agent access tokens
--
-- Run this once in the Supabase SQL editor, after vault.sql (and
-- guests.sql). Then deploy the MCP server in supabase/functions/vault-mcp
-- (see the README there).
--
-- An agent (Claude, another AI tool) reaches a vault through the vault-mcp
-- function with a token the user made on their Profile page. Only a hash
-- of each token is kept; the token itself is shown once, when it's made.
-- Everything else about agents — checking tokens, reading and writing
-- notes, attributing edits to "agent:<name>" — happens in the function.

create table if not exists public.agent_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Shown in the app and recorded on every edit as "agent:<name>".
  name text not null check (name ~ '^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$'),
  -- SHA-256 of the token, hex.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists agent_tokens_owner_idx on public.agent_tokens (owner_id);

alter table public.agent_tokens enable row level security;

drop policy if exists "Own agent tokens" on public.agent_tokens;
create policy "Own agent tokens" on public.agent_tokens
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Guests have no agent access.
drop policy if exists "Guests make no agent tokens" on public.agent_tokens;
create policy "Guests make no agent tokens" on public.agent_tokens
  as restrictive
  for insert to authenticated
  with check (not (select public.is_guest()));

-- Users list, make and revoke their tokens; the function (service role)
-- looks them up and records when they were last used.
revoke all on public.agent_tokens from anon, authenticated;
grant select (id, name, created_at, last_used_at) on public.agent_tokens to authenticated;
grant insert (name, token_hash) on public.agent_tokens to authenticated;
grant delete on public.agent_tokens to authenticated;
