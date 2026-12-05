package app.startblank.record

import kotlin.math.max
import kotlin.math.min

// Keeps the record up to date as the writer types, like the web editor's
// provenance field (src/lib/editor/provenance.ts). The text field reports
// whole new texts, so each change is found by trimming the common start
// and end; the cursor breaks ties (typing "a" into "aa"), so the change is
// placed where the writer actually is.
class TrackedText(
    val text: String,
    val tags: ByteArray,
    val stats: WritingStats,
) {
    val pasteRanges: List<PasteRange> get() = Provenance.pasteRanges(tags)

    fun content(imported: Boolean) = NoteContent(text, stats, pasteRanges, imported)

    // `pasted`: the change came from the clipboard (the text field asked
    // for its contents just before).
    fun change(newText: String, cursorEnd: Int, pasted: Boolean): TrackedText {
        if (newText == text) return this
        val maxCommon = min(text.length, newText.length)
        var prefix = 0
        while (prefix < maxCommon && text[prefix] == newText[prefix]) prefix++
        var suffix = 0
        while (suffix < maxCommon - prefix && text[text.length - 1 - suffix] == newText[newText.length - 1 - suffix]) suffix++

        val removed = text.length - suffix - prefix
        val inserted = newText.length - suffix - prefix
        // A pure insert or delete inside a run of identical characters fits
        // several places; slide it back to where the cursor ended up.
        if (removed == 0) {
            while (prefix > 0 && prefix + inserted > cursorEnd && newText[prefix - 1] == newText[prefix + inserted - 1]) prefix--
        } else if (inserted == 0) {
            while (prefix > 0 && prefix > cursorEnd && text[prefix - 1] == text[prefix + removed - 1]) prefix--
        }
        val oldEnd = prefix + removed
        val (next, removedPasted) = Provenance.applyEdit(tags, prefix, oldEnd, inserted, pasted)

        var s = stats.copy(pastedChars = max(0, stats.pastedChars - removedPasted))
        s = when {
            pasted -> s.copy(pasteEvents = s.pasteEvents + 1, pastedChars = s.pastedChars + inserted)
            inserted == 0 -> s.copy(edits = s.edits + 1)
            else -> s.copy(keystrokes = s.keystrokes + inserted)
        }
        return TrackedText(newText, next, s)
    }

    companion object {
        fun of(content: NoteContent) =
            TrackedText(content.body, Provenance.tags(content.body.length, content.pasteRanges), content.stats)
    }
}
