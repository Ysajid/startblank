-- startblank: the in-app assistant
--
-- Run this once in the Supabase SQL editor, after vault.sql and
-- guests.sql. Then deploy the function in supabase/functions/assistant
-- (see the README there).
--
-- The assistant is a thinking partner that reads the vault and never
-- writes to it. Each user brings their own Anthropic API key; the function
-- encrypts it with a server secret before it reaches this table, and the
-- app can only ever read back its last four characters.

create table if not exists public.assistant_keys (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  -- AES-GCM, base64: 12-byte IV followed by the ciphertext. Bound to the
  -- owner id, so a row copied to another account won't decrypt.
  ciphertext text not null,
  -- e.g. "…a1B2", shown on the Profile page.
  key_hint text not null check (char_length(key_hint) <= 8),
  updated_at timestamptz not null default now()
);

alter table public.assistant_keys enable row level security;

drop policy if exists "Own assistant key" on public.assistant_keys;
create policy "Own assistant key" on public.assistant_keys
  for select to authenticated
  using (owner_id = (select auth.uid()));

-- Users see only the hint; saving and removing a key go through the
-- function (service role), which does the encrypting.
revoke all on public.assistant_keys from anon, authenticated;
grant select (owner_id, key_hint, updated_at) on public.assistant_keys to authenticated;

-- The user's own one-click prompts, next to the built-in ones.
create table if not exists public.assistant_prompts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  prompt text not null check (char_length(btrim(prompt)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists assistant_prompts_owner_idx on public.assistant_prompts (owner_id, created_at);

alter table public.assistant_prompts enable row level security;

drop policy if exists "Own assistant prompts" on public.assistant_prompts;
create policy "Own assistant prompts" on public.assistant_prompts
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Guests have no assistant.
drop policy if exists "Guests make no assistant prompts" on public.assistant_prompts;
create policy "Guests make no assistant prompts" on public.assistant_prompts
  as restrictive
  for insert to authenticated
  with check (not (select public.is_guest()));

revoke all on public.assistant_prompts from anon, authenticated;
grant select, delete on public.assistant_prompts to authenticated;
grant insert (name, prompt) on public.assistant_prompts to authenticated;
grant update (name, prompt) on public.assistant_prompts to authenticated;
