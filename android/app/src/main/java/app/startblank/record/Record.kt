package app.startblank.record

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import kotlin.math.max
import kotlin.math.min

// The hand-writing record, ported from the web app (src/lib/noteFile.ts,
// src/lib/provenance.ts, src/lib/blankScore.ts). It has to agree with the
// web app character for character: both read and write the same `record`
// column, and offsets are UTF-16 code units in JavaScript and Kotlin alike.
// RecordFixturesTest checks this port against output of the TypeScript code.

data class WritingStats(
    val keystrokes: Long = 0,
    val edits: Long = 0,
    val pasteEvents: Long = 0,
    val pastedChars: Long = 0,
)

data class PasteRange(val start: Int, val length: Int)

data class NoteContent(
    val body: String,
    val stats: WritingStats,
    val pasteRanges: List<PasteRange>,
    // Brought in from elsewhere (a zip import): no Blank Score.
    val imported: Boolean = false,
)

// ---- Pasted characters (provenance.ts) ---------------------------------------

data class Run(val start: Int, val length: Int, val isPasted: Boolean)

object Provenance {
    // tags[i] == 1: character i was pasted (or written outside the app).
    fun applyEdit(tags: ByteArray, oldStart: Int, oldEnd: Int, insertedLength: Int, insertIsPasted: Boolean): Pair<ByteArray, Int> {
        var removedPasted = 0
        for (i in oldStart until oldEnd) if (tags[i] == ONE) removedPasted++
        val next = ByteArray(tags.size - (oldEnd - oldStart) + insertedLength)
        tags.copyInto(next, 0, 0, oldStart)
        if (insertIsPasted && insertedLength > 0) next.fill(ONE, oldStart, oldStart + insertedLength)
        tags.copyInto(next, oldStart + insertedLength, oldEnd, tags.size)
        return next to removedPasted
    }

    fun runs(tags: ByteArray): List<Run> {
        val runs = ArrayList<Run>()
        var i = 0
        while (i < tags.size) {
            val pasted = tags[i] == ONE
            var j = i + 1
            while (j < tags.size && (tags[j] == ONE) == pasted) j++
            runs += Run(i, j - i, pasted)
            i = j
        }
        return runs
    }

    fun pasteRanges(tags: ByteArray): List<PasteRange> =
        runs(tags).filter { it.isPasted }.map { PasteRange(it.start, it.length) }

    fun tags(length: Int, ranges: List<PasteRange>): ByteArray {
        val tags = ByteArray(length)
        for (r in ranges) {
            val end = min(length, r.start + r.length)
            for (i in max(0, r.start) until end) tags[i] = ONE
        }
        return tags
    }

    private const val ONE: Byte = 1
}

// ---- The Blank Score (blankScore.ts) -----------------------------------------

data class ScoreBreakdown(val organicRatio: Double, val keptRatio: Double, val revisionCredit: Double, val score: Double)

object BlankScore {
    private const val REVISION_BASELINE = 0.9
    private const val REVISION_HEADROOM = 0.1

    fun compute(stats: WritingStats, finalLength: Int): ScoreBreakdown {
        val organicDenominator = max(stats.keystrokes + stats.pastedChars, 1).toDouble()
        val organicRatio = stats.keystrokes / organicDenominator
        val lengthSafe = max(finalLength, 1).toDouble()
        val pasteReliance = min(stats.pastedChars / lengthSafe, 1.0)
        val keptRatio = 1 - pasteReliance
        val revisionDensity = stats.edits / lengthSafe
        val revisionCredit = min(1.0, REVISION_BASELINE + REVISION_HEADROOM * revisionDensity)
        val raw = 100 * organicRatio * keptRatio * revisionCredit
        return ScoreBreakdown(organicRatio, keptRatio, revisionCredit, max(0.0, min(100.0, raw)))
    }
}

// ---- The stored record (noteFile.ts) -------------------------------------------

object NoteRecord {
    fun serialize(content: NoteContent): String = buildJsonObject {
        // Same keys in the same order as the web app's serializeRecord.
        put("v", 2)
        put("keystrokes", content.stats.keystrokes)
        put("edits", content.stats.edits)
        put("pasteEvents", content.stats.pasteEvents)
        put("pastedChars", content.stats.pastedChars)
        put("pasted", buildJsonArray { content.pasteRanges.forEach { add(buildJsonArray { add(JsonPrimitive(it.start)); add(JsonPrimitive(it.length)) }) } })
        put("body", content.body)
        if (content.imported) put("imported", true)
    }.toString()

    private fun count(e: Any?): Long? {
        val d = (e as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: return null
        return if (d.isFinite() && d >= 0) d.toLong() else null
    }

    fun parse(text: String?): NoteContent? {
        if (text == null) return null
        return try {
            val r = Json.parseToJsonElement(text) as? JsonObject ?: return null
            val v = r["v"] as? JsonPrimitive
            val body = (r["body"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            val keystrokes = count(r["keystrokes"])
            val edits = count(r["edits"])
            val pasteEvents = count(r["pasteEvents"])
            val pastedChars = count(r["pastedChars"])
            val pasted = r["pasted"] as? JsonArray
            if (v == null || v.isString || v.doubleOrNull != 2.0 || body == null || keystrokes == null || edits == null ||
                pasteEvents == null || pastedChars == null || pasted == null
            ) return null
            NoteContent(
                body = body,
                stats = WritingStats(keystrokes, edits, pasteEvents, pastedChars),
                pasteRanges = pasted.mapNotNull { p ->
                    val pair = p as? JsonArray ?: return@mapNotNull null
                    val s = count(pair.getOrNull(0)) ?: return@mapNotNull null
                    val l = count(pair.getOrNull(1)) ?: return@mapNotNull null
                    PasteRange(s.toInt(), l.toInt())
                },
                imported = (r["imported"] as? JsonPrimitive)?.let { !it.isString && it.content == "true" } == true,
            )
        } catch (_: Exception) {
            null
        }
    }

    // ---- Attributing outside edits ----

    data class Hunk(val oldStart: Int, val oldEnd: Int, val newStart: Int, val newEnd: Int)

    private val LINE = Regex("[^\\n]*\\n|[^\\n]+$")

    // JavaScript's \s, spelled out: Java's \s is ASCII only, and Android
    // rejects the UNICODE_CHARACTER_CLASS flag that would widen it.
    private const val SPACE = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"
    private val WORD = Regex("[$SPACE]+|[\\p{L}\\p{M}\\p{N}_]+|[^$SPACE\\p{L}\\p{M}\\p{N}_]").toPattern()

    private fun splitLines(text: String): List<String> = if (text.isEmpty()) emptyList() else LINE.findAll(text).map { it.value }.toList()

    private fun splitWords(text: String): List<String> {
        val out = ArrayList<String>()
        val m = WORD.matcher(text)
        while (m.find()) out += m.group()
        return out
    }

    private const val MAX_DIFF_CELLS = 4_000_000L

    private data class TokenHunk(val a0: Int, val a1: Int, val b0: Int, val b1: Int)

    private fun lcsHunks(a: List<String>, b: List<String>): List<TokenHunk> {
        var head = 0
        while (head < a.size && head < b.size && a[head] == b[head]) head++
        var tail = 0
        while (tail < a.size - head && tail < b.size - head && a[a.size - 1 - tail] == b[b.size - 1 - tail]) tail++
        val n = a.size - head - tail
        val m = b.size - head - tail
        if (n == 0 && m == 0) return emptyList()
        if ((n + 1).toLong() * (m + 1) > MAX_DIFF_CELLS) return listOf(TokenHunk(head, head + n, head, head + m))

        val w = m + 1
        val lcs = IntArray((n + 1) * w)
        for (i in n - 1 downTo 0) {
            for (j in m - 1 downTo 0) {
                lcs[i * w + j] = if (a[head + i] == b[head + j]) lcs[(i + 1) * w + j + 1] + 1
                else max(lcs[(i + 1) * w + j], lcs[i * w + j + 1])
            }
        }

        val hunks = ArrayList<TokenHunk>()
        var openA = -1
        var openB = -1
        var i = 0
        var j = 0
        while (i < n || j < m) {
            if (i < n && j < m && a[head + i] == b[head + j]) {
                if (openA >= 0) hunks += TokenHunk(openA, head + i, openB, head + j)
                openA = -1
                i++
                j++
                continue
            }
            if (openA < 0) {
                openA = head + i
                openB = head + j
            }
            if (j < m && (i == n || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) j++ else i++
        }
        if (openA >= 0) hunks += TokenHunk(openA, head + n, openB, head + m)
        return hunks
    }

    private fun offsets(tokens: List<String>, start: Int = 0): IntArray {
        val out = IntArray(tokens.size + 1)
        out[0] = start
        for (k in tokens.indices) out[k + 1] = out[k] + tokens[k].length
        return out
    }

    // A line diff to find the changed blocks, then a word diff inside each.
    fun diffHunks(oldText: String, newText: String): List<Hunk> {
        val aLines = splitLines(oldText)
        val bLines = splitLines(newText)
        val aLineAt = offsets(aLines)
        val bLineAt = offsets(bLines)
        val hunks = ArrayList<Hunk>()
        for (block in lcsHunks(aLines, bLines)) {
            val aStart = aLineAt[block.a0]
            val bStart = bLineAt[block.b0]
            val aWords = splitWords(oldText.substring(aStart, aLineAt[block.a1]))
            val bWords = splitWords(newText.substring(bStart, bLineAt[block.b1]))
            val aWordAt = offsets(aWords, aStart)
            val bWordAt = offsets(bWords, bStart)
            for (h in lcsHunks(aWords, bWords)) {
                hunks += Hunk(aWordAt[h.a0], aWordAt[h.a1], bWordAt[h.b0], bWordAt[h.b1])
            }
        }
        return hunks
    }

    // Text inserted outside the app is marked like a paste; removed text
    // drops out of the counts.
    private fun reconcile(recorded: NoteContent, body: String): NoteContent {
        val hunks = diffHunks(recorded.body, body)
        var tags = Provenance.tags(recorded.body.length, recorded.pasteRanges)
        var stats = recorded.stats
        for (k in hunks.indices.reversed()) {
            val h = hunks[k]
            val inserted = h.newEnd - h.newStart
            val (next, removed) = Provenance.applyEdit(tags, h.oldStart, h.oldEnd, inserted, true)
            tags = next
            stats = stats.copy(
                pastedChars = max(0, stats.pastedChars - removed) + inserted,
                pasteEvents = stats.pasteEvents + if (inserted > 0) 1 else 0,
            )
        }
        return recorded.copy(body = body, stats = stats, pasteRanges = Provenance.pasteRanges(tags))
    }

    // ---- Loading ----

    data class Loaded(val content: NoteContent, val migrate: Boolean)

    private const val LEGACY_KEY = "startblank:"

    private fun readLegacy(text: String): NoteContent? {
        if (!text.startsWith("---\n")) return null
        val close = text.indexOf("\n---", 3)
        if (close == -1 || (close + 4 < text.length && text[close + 4] != '\n')) return null
        val lines = text.substring(4, close).split("\n")
        val idx = lines.indexOfLast { it.startsWith(LEGACY_KEY) }
        if (idx == -1) return null
        return try {
            val r = Json.parseToJsonElement(lines[idx].substring(LEGACY_KEY.length)) as? JsonObject ?: return null
            if ((r["v"] as? JsonPrimitive)?.doubleOrNull != 1.0) return null
            val rest = if (close + 5 <= text.length) text.substring(close + 5) else ""
            val others = lines.filterIndexed { i, _ -> i != idx }
            val body = if (others.isNotEmpty()) "---\n${others.joinToString("\n")}\n---\n$rest" else rest
            parse(JsonObject(r + mapOf("v" to JsonPrimitive(2), "body" to JsonPrimitive(body))).toString())
        } catch (_: Exception) {
            null
        }
    }

    fun load(fileText: String, recordText: String?): Loaded {
        val text = fileText.replace("\r\n", "\n")
        readLegacy(text)?.let { return Loaded(it, migrate = true) }
        val recorded = parse(recordText) ?: NoteContent("", WritingStats(), emptyList())
        return Loaded(if (recorded.body == text) recorded else reconcile(recorded, text), migrate = false)
    }
}
