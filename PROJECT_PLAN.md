# Startblank — Project Plan

## 0. Direction (v2): a hand-written vault

Startblank is now a note-taking app in the spirit of Obsidian — a vault of
linked Markdown notes — with the original idea kept at its core: **it
takes a human to think**. Every note keeps an honest record of how much of
it was written by hand, and pasted text stays visibly marked.

- **Accounts, synced vaults.** Sign in (Supabase Auth, email + password) and
  the same vault is on every device.
- **Notes live in Supabase Postgres** (`supabase/vault.sql`): one row per
  note — its Markdown text and its hand-writing record, saved together —
  plus folders and a revision history tagged by author (`app`, later
  `agent:<name>`). Row-level security keeps each user to their own rows.
  Note text is written only through `save_note()`, which refuses a save
  starting from an outdated version and records the revision, so a
  modified client can't skip either rule. Paths are checked by the table
  itself. (Earlier versions stored notes as files — in Supabase Storage,
  then on a droplet — and then in Postgres on a droplet; the schema is the
  same as that last one, so moving to self-hosted Postgres later is a
  matter of where it runs.)
- **Notes stay plain Markdown.** Paths look like file paths
  (`Ideas/On walking.md`), so a vault exports cleanly as a folder of
  Markdown files, and agents read and write ordinary Markdown.
- **The writing record is honest about outside edits.** The record keeps a
  copy of the text as the app last saved it. When the stored text differs
  (an agent or another tool changed it), the app diffs the two — by line,
  then by word — and marks exactly the inserted text as not written here,
  the same way pasted text is marked; removed text drops out of the
  counts. This is deterministic, so every device reaches the same result,
  and an agent can't raise a note's score by editing it. A note with no
  record counts as written elsewhere. An outside edit to a note with
  unsaved changes produces a conflict copy.
- **Obsidian basics:** folder tree, `[[wikilinks]]` (incl. `[[Note|alias]]`,
  `[[Folder/Note]]`), linked mentions (backlinks), quick switcher
  (Ctrl/Cmd+O, creates on miss), full-text search, and a rendered
  reading view (Ctrl/Cmd+E).
- **Daily notes.** "Today" (top left) opens the note for today's date,
  `<folder>/YYYY-MM-DD.md`, making it if needed; the app opens on it unless
  a note link names another. The folder (default `Daily`) is set on the
  Profile page and kept in the account's metadata; guests' daily notes go
  at the top level.
- **Blank mode** (Ctrl/Cmd+. or "Blank" on a note): only the note's text
  on the page; header, sidebar, panels, title, mentions, Mirror and its
  comments are hidden. A small bar at the bottom fades out while typing and
  comes back on mouse move: background sound (Rain, Waves, Brown, Pink,
  White; made with Web Audio in `src/lib/ambient.ts`, no audio files),
  volume, optional key clicks, word count, full screen, Exit (Esc). Sound
  choices are kept with the other device preferences.
- **Sync model.** Signing in fetches only the vault's note list with
  version numbers; a note is downloaded the first time it is opened, and
  only open notes are re-fetched when their version changes (checked on
  focus and every 30s). Saves happen ~0.8s after typing stops and name the
  version they started from; if the note changed since, the server refuses
  the save and nothing is overwritten — the server's version keeps the
  name and the local one is saved as `Name (conflict <date>).md`.
- **A copy on each device.** The vault (opened notes, the listing of the
  rest, and edits not saved yet) is kept in IndexedDB per account
  (`src/lib/vaultCache.ts`). The vault opens at once from it and works
  offline; notes already opened aren't downloaded again unless their
  version changed; edits made offline are saved when the app next reaches
  the server, through the same versioned saves (so a note changed
  elsewhere meanwhile becomes a conflict copy). Signing out deletes it.
  Changes still arrive by the 30s check — no realtime push, by choice.
- **Agents, over MCP.** `supabase/functions/vault-mcp` is an MCP server
  (Supabase Edge Function). Users make a token per agent on their Profile
  page (`supabase/agents.sql` keeps only its hash). Agents can list, read,
  search, find backlinks and write notes; writes are version-checked like
  the app's, recorded as `agent:<name>`, and leave the hand-writing record
  alone, so the app marks agent text as not written by hand. No deleting
  or moving by agents yet.
- **An assistant that never writes.** Mirror, opened with Reflect beside a note, is a
  thinking partner (`supabase/functions/assistant`, Claude Opus 5.5): ask
  about the note or the vault, get probing questions, or get suggestions
  aimed at a goal and a writing style: the writer's own, or one of six
  built in (Storyteller, Document writer, Note taker, Reporter, Essayist,
  Letter writer; `assistant/styles.ts`), which they can adapt on the
  Profile page. Suggestions and questions
  about a passage appear as comments in the note's margin beside it
  (highlighted, kept on the passage while the writer edits, dismissable,
  with Reply into the chat); suggestions describe a change, and nothing is
  applied. Ctrl+Space shows two or three short questions in muted text
  under the cursor's line, to keep writing from there; they are never part
  of the text, and Esc clears them. There is no write tool. It reads other notes with the MCP server's read
  tools. Six built-in prompts plus the writer's own (`assistant_prompts`).
  Each user brings their own Anthropic key, stored encrypted
  (`supabase/assistant.sql`). Chats live in memory, per note. Once the
  assistant has seen a note, later edits reach it as a line diff, not a
  fresh copy; the panel shows the tokens each chat has used, and the
  function logs counts (never content) as `assistant_usage`.
- **Search and backlinks run in the same database** as the notes (SQL
  functions in `vault.sql`), so they are never out of date: Postgres full-text search ('simple' config,
  multilingual, prefix matching while typing, title substrings) and a
  `links` column for `[[link]]` targets.
- **Renames keep links working.** Renaming a note or folder rewrites the
  `[[links]]` that pointed at it, in the app (`src/lib/relink.ts`), not
  the database: the server's backlinks find the linking notes, and the
  app edits and saves them like any other change, so versions, conflict
  copies and revisions apply as usual. Links keep their style (title or
  path, alias, heading); the new text counts as pasted only where the old
  text was.
- **An Android app** (`android/`, Kotlin and Jetpack Compose) on the same
  vault: sign in, browse and search, write with autosave, version-checked
  saves and conflict copies, and the same hand-writing record and Blank
  Score as the web (the Kotlin port is checked against the TypeScript
  code's output). Phases and limits in `android/README.md`.
- **Setup:** run `supabase/schema.sql`, `supabase/accounts.sql`,
  `supabase/vault.sql`, `supabase/guests.sql`, `supabase/agents.sql`,
  then `supabase/assistant.sql` in the Supabase SQL editor, and deploy
  `supabase/functions/vault-mcp` and `supabase/functions/assistant` (see
  their READMEs).

Not yet: saved assistant chats, agent deletes/moves,
semantic search, synced settings and assistant summaries (planned below), per-user storage
limits, account export/deletion, attachments/images, a size limit on the
device copy.

### Plan: semantic search

Find notes by meaning, not just words — for the app's search, a "related
notes" list beside a note, and an MCP tool for agents.

- **Storage:** pgvector in the same Supabase database. A `note_chunks`
  table (`note_id`, `owner_id`, `chunk`, `content`, `embedding`,
  `note_version`), owner-only by RLS like the notes. Notes are split by
  heading/paragraph into ~500-token chunks so long notes match on the part
  that's relevant.
- **Embedding happens in the API layer, not on save:** an Edge Function
  (`embed-notes`) run every minute by Supabase Cron picks notes whose
  chunks are older than the note (`note_version < version`), re-chunks and
  embeds them. That covers app saves, agent writes and imports alike,
  never embeds on every autosave, and keeps the browser out of it.
- **Model — needs your decision:** notes are multilingual (Bangla
  included), so Supabase's built-in `gte-small` (free, runs in the
  function, English-focused) is weak. Recommended: Voyage AI
  (`voyage-3.5` / multilingual), which means note text goes to a third
  party — say so in the app, and let users opt out per account.
- **Querying:** a `semantic_search` path in the function (embed the query,
  nearest chunks by cosine, one hit per note) merged with today's
  full-text search by reciprocal-rank fusion, so exact words still win
  when they match. Related notes = nearest neighbours of a note's own
  chunks. MCP gets a `semantic_search` tool.
- **Order:** chunks table + cron embedder → MCP tool (easy to try) →
  app search merge → related-notes panel.

### Plan: synced settings

Today theme, font, pasted-text highlighting and the contents toggle are per
browser (`localStorage`); name, bio and writing styles are in Supabase
user metadata.

- **Where:** a `user_settings` table (`owner_id` primary key, `settings`
  jsonb, `updated_at`), owner-only by RLS. Not user metadata: metadata is
  copied into every session token, so it grows every request and is
  already carrying the writing styles. Move the profile into the same
  table at the same time (read metadata once as a fallback, then drop it).
- **Which settings sync:** theme, font, highlight pasted, contents panel,
  and later AI preferences. Per-device ones stay local (sidebar widths,
  last open note).
- **Sync:** load with the vault listing; apply local values first so
  nothing flickers; save debounced, last write wins per key (settings are
  small and rarely edited on two devices at once). Picked up on the same
  30s check / focus refresh as notes. Cached in the device copy so they
  apply offline.
- **Guests:** synced like everyone else; deleted with the guest.

### Plan: assistant token use

Each person pays for the assistant with their own key, so it should send
the model no more than an answer needs. Done so far: per-chat token counts
in the panel and the function logs, and note edits sent as diffs. Next, in
order:

- **Note summaries, written by a model.** A `note_summaries` table
  (`owner_id`, `path`, `summary`, `body_hash`, `body_chars`,
  `updated_at`), owner-only by RLS. A cheap model (Haiku 5.5) writes a
  few hundred words: what the note argues, its sections in order, where
  it stops. Made lazily by the assistant function, on the user's key,
  the first time a prompt needs it.
- **Refreshed on change, never on a timer.** When a call needs the
  summary and the note's hash differs from the stored one, measure the
  change: a line diff (`noteDiff`) against the stored text and the share
  of characters touched. Small edits (under ~15% of the note, and no
  heading added, removed or renamed) keep the old summary for this call
  and send it together with the diff. A significant change marks the
  summary stale: this call still uses the old summary plus the changes,
  and the *next* call that needs it rewrites it first. Keeping that
  needs the text the summary was made from (`summarized_body`), or at
  least its line hashes.
- **Each prompt picks how much of the note it gets:** `full` for
  Suggest changes and What's unclear? (suggestions quote the note
  exactly), summary plus the last few paragraphs for What next?, summary
  alone for Ask me questions, Challenge my argument and Connect to my
  notes, and the selection plus its section when text is selected.
  Custom prompts default to `full`, with a choice in the prompt editor;
  questions typed in your own words start from the summary.
- **The assistant fetches more when it needs it.** The app keeps sending
  the full note to the function (that costs no tokens); a new
  `read_open_note(section?)` tool hands the model the whole note or one
  section from it. `read_note` on other notes returns their summary first
  and the full text only when asked for.
- **Model picked automatically per prompt.** The question prompts (Ask me
  questions, What next?, Challenge my argument, Connect to my notes) run
  on Sonnet 5.5 at low effort; suggestions and free questions stay on
  Opus 5.5. No setting; the panel's token counts show the difference.
- **Trim long chats in one go.** Past a size limit, replace old tool
  results and superseded note copies in the history with short
  placeholders, all at once, since each trim costs one cache rebuild.
- **Check each step against the token counts** (`assistant_usage` in the
  function logs) before moving to the next.

The sections below are the original v1 plan; §3's "no accounts" and §6's
"no user accounts" are superseded by the above.

## 1. Vision

A distraction-free writing tool: one blank page, nothing else. You write, you
finish, you get a read-only link to share. Behind the scenes, the app scores
*how* the text was produced — rewarding genuine typing and revision, and
discounting copy-paste — as a "Blank Score."

## 2. Goals

- The best possible plain-text writing surface: no clutter, fast, calm.
- Personalization that doesn't get in the way: theme (light / dark / sepia)
  and font choice, persisted per user/browser.
- One-click publish: turn the current draft into a permanent, view-only,
  shareable link.
- A transparent, gameable-but-honest "Blank Score" that signals how much of
  a piece was actually written (vs. pasted) by its author.

## 3. Non-Goals (v1)

- No real-time collaboration / multiplayer editing.
- No accounts required to write or share (anonymous by default).
- No rich formatting (bold/italic/images) — plain text only, to keep the
  writing signal (keystrokes vs. paste) unambiguous.
- No editing of a document after it has been published to a share link
  (published = frozen snapshot).

## 4. Core Features

### 4.1 The writing page
- Single centered text area, generous line height/margins, no toolbar.
- Autosave to local storage as the user types (draft recovery on reload).
- Live word/character count, unobtrusive (corner, low contrast).

### 4.2 Theme
- Light, Dark, Sepia. Toggle in a corner menu, applied instantly via CSS
  variables. Persisted in `localStorage`.

### 4.3 Font selection
- A small curated set (e.g. a serif, a sans, and a monospace — 3-5 options
  total, not an open web-font picker) to keep the surface simple.
- Persisted in `localStorage`.

### 4.4 Publish / Share
- "Publish" button finalizes the current draft: computes final stats +
  Blank Score, stores an immutable snapshot server-side, returns a
  short-slug URL (e.g. `startblank.app/s/x7f2q`).
- The share view is read-only: rendered text, theme it was written in, and
  the Blank Score badge. No edit affordance, no way to discover other
  documents (slugs are unguessable, not listed/indexed).

## 5. The Blank Score

### 5.1 What we're measuring

While the user writes, the client instruments four raw signals:

| Signal | Definition |
|---|---|
| `K` (keystrokes) | Character-producing key presses (typing), excluding paste-inserted text |
| `E` (edits) | Backspace/delete presses, plus retyping over a selection (corrections & revisions) |
| `P` / `Pc` | Number of paste events, and total characters inserted via paste |
| `L` | Final character count of the published document |

These are counted client-side as the user types (keydown/input event
listeners) and submitted alongside the final text on publish. We only need
counts, never keystroke *content* or timing — so no keylogging-style replay
of what was typed, which matters for user trust.

### 5.2 The formula

Two intermediate ratios:

- **Organic Ratio** — how much of the "input effort" was typed vs. pasted:
  `OR = K / (K + Pc)`  → 1.0 if 100% typed, 0.0 if 100% pasted.

- **Paste Reliance** — how much of the *final* document is literally
  pasted-in text:
  `PR = Pc / L`  → 0 if nothing pasted, approaches 1 if the doc is mostly paste.

- **Revision Density** — how much correction/editing happened relative to
  the size of the finished piece (signal that the author refined their
  work rather than dumping a first draft):
  `RD = E / L`

Revision credit, with a **0.9 baseline** for clean, unedited typing —
simply writing your own words already scores highly — and only a small
additional 0.1 available from editing, capped so editing can't run away
with the score:

  `f(RD) = min(1, 0.9 + 0.1 × RD)`

**Blank Score** (0–100):

  `BlankScore = 100 × OR × (1 − min(PR, 1)) × f(RD)`

### 5.3 Why this shape

- Multiplying (rather than averaging) `OR` and `(1 − PR)` means heavy
  pasting tanks the score regardless of how much editing happened around
  it — you can't paste a paragraph and edit your way to a high score.
- `f(RD)` gives a high floor (90/100) to anyone who types their own words
  with no paste at all — that's the primary signal of "purity." Editing on
  top of that is real but secondary: it can only add another 10 points,
  reaching the full 100 once edits are at least as numerous as the final
  document's length (`RD ≥ 1`). Editing nudges the score, it doesn't
  define it.
- Everything is derived from *counts*, not content, so it's cheap to
  compute, doesn't require storing keystroke logs, and is easy to display
  or explain to the user.

### 5.4 Worked examples

| Scenario | K | E | Pc | L | OR | PR | RD | Score |
|---|---|---|---|---|---|---|---|---|
| Typed clean, no edits, no paste | 500 | 0 | 0 | 500 | 1.0 | 0 | 0 | 90 |
| Typed & fully revised, no paste | 500 | 500 | 0 | 500 | 1.0 | 0 | 1.0 | 100 |
| Half pasted, rest typed & edited | 250 | 100 | 250 | 500 | 0.5 | 0.5 | 0.2 | 23 |
| Entirely pasted | 0 | 0 | 500 | 500 | 0 | 1.0 | 0 | 0 |

Reaching the full revision cap (`f(RD) = 1`) takes `E ≥ L` — at least as
many edits as the document's final length. Anything less lands somewhere
between 90 and 100, in proportion to `RD`.

### 5.5 Open calibration question

The constants (0.9 baseline, the 0.1 revision headroom, the multiplicative
shape) are a reasonable v1, not a law of nature. Plan is to ship this, log the raw
signals for real documents, and revisit weighting once we can see the
score distribution against pieces we can eyeball as "clearly copy-pasted"
vs. "clearly hand-written."

## 6. Data model

```
Document
  id            uuid (internal)
  slug          string (public, unguessable, ~8 chars)
  content       text (final, immutable once published)
  theme         enum(light|dark|sepia)  -- theme it was authored in
  font          enum(...)
  stats:
    keystrokes       int  (K)
    edits            int  (E)
    pasteEvents      int  (P)
    pastedChars      int  (Pc)
    finalLength      int  (L)
  blankScore    float (0-100, computed at publish time)
  createdAt     timestamp
```

No user accounts in v1 — a document is owned by whoever holds its slug
(and, if desired later, a locally-stored "edit token" for the author only,
used purely so an author's own browser can recognize "your published
pieces," not for auth).

## 7. Architecture (proposed)

- **Frontend**: single-page app (React/Next.js or plain Vite+React — no
  need for SSR beyond the share page). Client owns all instrumentation
  (keystroke/edit/paste counters) and localStorage for draft + prefs.
- **Backend**: minimal API — `POST /documents` (publish: takes final text +
  stats, computes score server-side so it can't be spoofed by a modified
  client, returns slug) and `GET /documents/:slug` (fetch for the read-only
  view). A small serverless function + Postgres (or SQLite for early days)
  is plenty; no need for anything heavier at this scale.
- **Security**: the share page renders user-supplied text — must be
  escaped/rendered as plain text (never `dangerouslySetInnerHTML` on raw
  content) to avoid stored XSS. Rate-limit publish to prevent spam/abuse of
  storage.

## 8. Milestones

1. **Scaffolding** — repo setup, framework choice, deploy pipeline.
2. **Writing surface** — the blank page, theme switcher, font picker,
   local autosave. (No backend yet — fully usable offline-first draft.)
3. **Instrumentation** — wire up keystroke/edit/paste counters client-side;
   surface a live (draft, unpublished) Blank Score for feedback.
4. **Publish & share** — backend endpoint, slug generation, read-only share
   view, server-side score computation.
5. **Polish** — mobile responsiveness, score badge design, empty/error
   states, basic analytics (docs published, score distribution).
6. **Calibration pass** — review real Blank Score data, tune formula
   constants if needed.

## 9. Open questions for the product owner

- Should published documents ever expire, or are they permanent?
- Any length limit on a single piece?
- Should the Blank Score be shown to the *writer* while drafting (as
  encouragement/gamification) or only revealed on publish?
- Any interest in an "edit token" so an author can find their own past
  published pieces without a full account system?
