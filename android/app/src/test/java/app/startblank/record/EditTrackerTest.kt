package app.startblank.record

import org.junit.Assert.assertEquals
import org.junit.Test

class EditTrackerTest {
    private val empty = TrackedText.of(NoteContent("", WritingStats(), emptyList()))

    private fun TrackedText.type(text: String, at: Int = this.text.length): TrackedText {
        val next = this.text.substring(0, at) + text + this.text.substring(at)
        return change(next, at + text.length, pasted = false)
    }

    @Test
    fun countsTypingCharacterByCharacter() {
        var t = empty
        for (c in "hello") t = t.type(c.toString())
        assertEquals("hello", t.text)
        assertEquals(WritingStats(keystrokes = 5), t.stats)
        assertEquals(emptyList<PasteRange>(), t.pasteRanges)
    }

    @Test
    fun marksPastesAndTakesDeletedPastesBackOut() {
        var t = empty.type("I wrote ")
        t = t.change("I wrote this quote", 18, pasted = true)
        assertEquals(listOf(PasteRange(8, 10)), t.pasteRanges)
        assertEquals(WritingStats(keystrokes = 8, pasteEvents = 1, pastedChars = 10), t.stats)
        // Delete "quote" (pasted): an edit, and it leaves the paste count.
        t = t.change("I wrote this ", 13, pasted = false)
        assertEquals(WritingStats(keystrokes = 8, edits = 1, pasteEvents = 1, pastedChars = 5), t.stats)
        assertEquals(listOf(PasteRange(8, 5)), t.pasteRanges)
    }

    @Test
    fun placesAmbiguousInsertsAtTheCursor() {
        // Pasting "a" between the a's of "aa" at position 1.
        val t = TrackedText.of(NoteContent("aa", WritingStats(keystrokes = 2), emptyList())).change("aaa", 1, pasted = true)
        assertEquals(listOf(PasteRange(0, 1)), t.pasteRanges)
        val u = TrackedText.of(NoteContent("aa", WritingStats(keystrokes = 2), emptyList())).change("aaa", 3, pasted = true)
        assertEquals(listOf(PasteRange(2, 1)), u.pasteRanges)
    }

    @Test
    fun autocorrectReplacementCountsAsTyping() {
        val t = TrackedText.of(NoteContent("teh ", WritingStats(keystrokes = 4), emptyList())).change("the ", 4, pasted = false)
        assertEquals(6L, t.stats.keystrokes)
        assertEquals("the ", t.text)
    }

    @Test
    fun savedContentReloadsTheSame() {
        val t = empty.type("abc").change("abcXYZ", 6, pasted = true)
        val reloaded = NoteRecord.load(t.text, NoteRecord.serialize(t.content(false))).content
        assertEquals(t.content(false), reloaded)
    }
}
