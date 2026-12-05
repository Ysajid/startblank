# startblank for Android

A native Android app (Kotlin, Jetpack Compose) for the same vault as the
web app: same Supabase project, same tables, same rules. A note written on
the phone opens on the web with its Blank Score intact, and the other way
round.

## What it must keep exactly as the web app does

The phone is one more device on the same vault, so it follows the
contract in `supabase/vault.sql` and `src/lib/noteFile.ts`:

- **Saves go through `save_note(path, body, record, base_version)`**, never
  a direct write. A save that starts from an outdated version is refused;
  the app then re-reads the note and, if the text really diverged, keeps
  both: the server's version under the original name, the phone's as
  "Name (conflict …).md" (as `VaultSync.keepBoth` does).
- **The hand-writing record** (`record`, JSON `v: 2`) is saved with every
  body: keystrokes, edits, paste events, pasted characters, the pasted
  ranges, and the body as last saved. Offsets are UTF-16 code units in
  both JavaScript and Kotlin, so ranges mean the same thing on both.
- **Outside edits are reconciled the same way on load:** if the body
  differs from the record's copy, a line-then-word diff marks the new
  text as not written here. The Kotlin port is checked against fixtures
  produced by the TypeScript code (`scripts/record-fixtures.ts`), so both
  apps mark the same characters.
- **Typed vs pasted:** a paste through the text menu is detected by
  wrapping the clipboard the text field reads from; everything else is
  typing. Deletions count as edits. Same counting as
  `src/lib/editor/provenance.ts`.
- **The Blank Score** uses the same formula (`src/lib/blankScore.ts`).

## Phases

### Phase 1 — a writing app (this build)

- Email and password sign-in (accounts created on the web or here),
  session kept between launches.
- The vault: folders and notes as a tree, search as you type
  (`search_notes`), pull to refresh, refresh when the app comes back.
- Writing: a full-screen editor, autosave (0.8 s after typing stops, and
  when the app goes to the background), version-checked saves, conflict
  copies, pasted text highlighted (can be turned off), the Blank Score in
  the top bar.
- New note, new folder, rename and delete a note.
- Themes (light, dark, sepia) and writing fonts (serif, sans, mono).
- Debug APK for testing on your own phone.

### Phase 2 — on par for reading and linking

- Markdown preview / live styling (headings, emphasis, lists, quotes).
- `[[Wikilinks]]`: tap to open, backlinks list, link rewriting on rename
  (port of `src/lib/relink.ts`), folder rename and delete.
- An offline copy of the vault (Room), with saves queued while offline.
- Writing without an account (guests, `signInAnonymously`).
- The Courier Prime typewriter font.

### Phase 3 — the rest

- The assistant panel (same Edge Function, same SSE events).
- Publishing a note, profile and writing styles.
- Release signing, an app bundle, and a Play Store listing.

## Known limits

- Text inserted by the keyboard itself (a clipboard chip in Gboard, voice
  dictation) arrives like typing, so it counts as typed. Reading the
  clipboard to check would show Android's "pasted from clipboard" notice
  on every insertion, so the app doesn't. The web app has the same limit
  on mobile browsers.
- No undo yet.

## Building

Needs a JDK 17+ and the Android SDK (platform 35, build tools 35).

```
cd android
./gradlew assembleDebug        # → app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest    # record, diff and score tests
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The Supabase URL and publishable key are read from the repository's
`.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) at build
time; they are public values, the same ones the web app ships.

To regenerate the cross-check fixtures after changing `noteFile.ts`:

```
npx vite-node android/scripts/record-fixtures.ts
```
