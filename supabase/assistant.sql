-- startblank: the in-app assistant
--
-- Run this in the Supabase SQL editor, after vault.sql and
-- guests.sql. Then deploy the function in supabase/functions/assistant
-- (see the README there).
--
-- The assistant is a thinking partner that reads the vault and never
-- writes to it. Each user brings their own API key for an AI platform
-- (Anthropic, OpenAI, Google Gemini, OpenRouter, OpenCode Zen, or any
-- OpenAI-compatible endpoint), one key per platform, and picks the one
-- Mirror uses. The function encrypts each key with a server secret before
-- it reaches this table, and the app can only ever read back its last
-- four characters.
--
-- Safe to run again, and upgrades the earlier one-key (Anthropic only)
-- table in place: existing keys become active Anthropic keys.

create table if not exists public.assistant_keys (
  owner_id uuid not null references auth.users (id) on delete cascade,
  provider text not null default 'anthropic',
  -- AES-GCM, base64: 12-byte IV followed by the ciphertext. Bound to the
  -- owner id, so a row copied to another account won't decrypt.
  ciphertext text not null,
  -- e.g. "…a1B2", shown on the Profile page.
  key_hint text not null check (char_length(key_hint) <= 8),
  -- The model id, for every platform but Anthropic.
  model text,
  -- The endpoint, for a custom OpenAI-compatible platform only.
  base_url text,
  -- The key Mirror uses: at most one per user.
  active boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (owner_id, provider)
);

alter table public.assistant_keys add column if not exists provider text not null default 'anthropic';
alter table public.assistant_keys add column if not exists model text;
alter table public.assistant_keys add column if not exists base_url text;
alter table public.assistant_keys add column if not exists active boolean not null default false;

-- From one key per user to one per user and platform.
do $$
begin
  if (
    select count(*) from information_schema.key_column_usage
    where table_schema = 'public' and table_name = 'assistant_keys' and constraint_name = 'assistant_keys_pkey'
  ) = 1 then
    alter table public.assistant_keys drop constraint assistant_keys_pkey;
    alter table public.assistant_keys add constraint assistant_keys_pkey primary key (owner_id, provider);
    update public.assistant_keys set active = true;
  end if;
end $$;

alter table public.assistant_keys drop constraint if exists assistant_keys_provider_check;
alter table public.assistant_keys add constraint assistant_keys_provider_check
  check (provider in ('anthropic', 'openai', 'gemini', 'openrouter', 'opencode', 'custom'));
alter table public.assistant_keys drop constraint if exists assistant_keys_model_check;
alter table public.assistant_keys add constraint assistant_keys_model_check
  check (model is null or char_length(model) between 1 and 200);
alter table public.assistant_keys drop constraint if exists assistant_keys_base_url_check;
alter table public.assistant_keys add constraint assistant_keys_base_url_check
  check (base_url is null or (base_url like 'https://%' and char_length(base_url) <= 500));

create unique index if not exists assistant_keys_one_active on public.assistant_keys (owner_id) where active;

alter table public.assistant_keys enable row level security;

drop policy if exists "Own assistant key" on public.assistant_keys;
create policy "Own assistant key" on public.assistant_keys
  for select to authenticated
  using (owner_id = (select auth.uid()));

-- Users see only the hints; saving, switching and removing keys go through
-- the function (service role), which does the encrypting.
revoke all on public.assistant_keys from anon, authenticated;
grant select (owner_id, provider, key_hint, model, base_url, active, updated_at) on public.assistant_keys to authenticated;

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
