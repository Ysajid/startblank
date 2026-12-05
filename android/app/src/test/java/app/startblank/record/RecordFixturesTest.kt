package app.startblank.record

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test

// Expected values come from the web app's own code
// (android/scripts/record-fixtures.ts): both apps must mark the same text.
class RecordFixturesTest {
    private val fixtures: JsonObject by lazy {
        val text = javaClass.classLoader!!.getResource("record-fixtures.json")!!.readText()
        Json.parseToJsonElement(text).jsonObject
    }

    private fun stats(o: JsonObject) = WritingStats(
        o["keystrokes"]!!.jsonPrimitive.long,
        o["edits"]!!.jsonPrimitive.long,
        o["pasteEvents"]!!.jsonPrimitive.long,
        o["pastedChars"]!!.jsonPrimitive.long,
    )

    @Test
    fun diffsMatchTheWebApp() {
        for (f in fixtures["diffs"]!!.jsonArray.map { it.jsonObject }) {
            val a = f["a"]!!.jsonPrimitive.content
            val b = f["b"]!!.jsonPrimitive.content
            val expected = f["hunks"]!!.jsonArray.map {
                val h = it.jsonObject
                NoteRecord.Hunk(h["oldStart"]!!.jsonPrimitive.int, h["oldEnd"]!!.jsonPrimitive.int, h["newStart"]!!.jsonPrimitive.int, h["newEnd"]!!.jsonPrimitive.int)
            }
            assertEquals("diff of ${a.take(30)}", expected, NoteRecord.diffHunks(a, b))
        }
    }

    @Test
    fun loadingMatchesTheWebApp() {
        for (f in fixtures["loads"]!!.jsonArray.map { it.jsonObject }) {
            val body = f["body"]!!.jsonPrimitive.content
            val record = f["record"]!!.let { if (it is JsonNull) null else it.jsonPrimitive.content }
            val c = f["content"]!!.jsonObject
            val expected = NoteRecord.Loaded(
                NoteContent(
                    body = c["body"]!!.jsonPrimitive.content,
                    stats = stats(c["stats"]!!.jsonObject),
                    pasteRanges = c["pasteRanges"]!!.jsonArray.map {
                        PasteRange(it.jsonObject["start"]!!.jsonPrimitive.int, it.jsonObject["length"]!!.jsonPrimitive.int)
                    },
                    imported = c["imported"]?.jsonPrimitive?.boolean == true,
                ),
                migrate = f["migrate"]!!.jsonPrimitive.boolean,
            )
            assertEquals("load of ${body.take(30)}", expected, NoteRecord.load(body, record))
        }
    }

    @Test
    fun scoresMatchTheWebApp() {
        for (f in fixtures["scores"]!!.jsonArray.map { it.jsonObject }) {
            val s = BlankScore.compute(stats(f["stats"]!!.jsonObject), f["length"]!!.jsonPrimitive.int)
            assertEquals(f["score"]!!.jsonObject["score"]!!.jsonPrimitive.double, s.score, 1e-9)
        }
    }

    @Test
    fun recordsRoundTripInTheWebAppsFormat() {
        val content = NoteContent("hé\n😀", WritingStats(3, 1, 1, 2), listOf(PasteRange(3, 2)))
        val text = NoteRecord.serialize(content)
        assertEquals("""{"v":2,"keystrokes":3,"edits":1,"pasteEvents":1,"pastedChars":2,"pasted":[[3,2]],"body":"hé\n😀"}""", text)
        assertEquals(content, NoteRecord.parse(text))
        assertEquals(content.copy(imported = true), NoteRecord.parse(NoteRecord.serialize(content.copy(imported = true))))
    }
}
