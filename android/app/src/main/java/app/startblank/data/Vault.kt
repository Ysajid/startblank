package app.startblank.data

import app.startblank.record.NoteContent
import app.startblank.record.NoteRecord
import app.startblank.record.WritingStats
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import kotlin.coroutines.cancellation.CancellationException

// The signed-in user's vault on this phone: a port of the web app's
// VaultSync (src/lib/vaultSync.ts). Notes are listed up front and
// downloaded when opened; edits are saved 0.8 s after typing stops, each
// save naming the version it started from. When the server has moved on,
// nothing is lost: if the texts really diverged, the server's version keeps
// the name and ours is saved beside it as a conflict copy.
//
// Everything here runs on the main thread (network calls suspend), so
// entries need no locking; `serverLock` keeps writes to the server in order.

enum class SyncStatus { Loading, Synced, Saving, Offline }

data class VaultState(
    val status: SyncStatus = SyncStatus.Loading,
    val paths: List<String> = emptyList(),
    // Folders that exist on their own; folders holding notes come from paths.
    val folders: Set<String> = emptySet(),
    // Bumped when a note's text was replaced from the server, so an open
    // editor reloads instead of keeping what it had.
    val revisions: Map<String, Int> = emptyMap(),
    val notice: String? = null,
)

class Vault {
    private class Entry(
        var content: NoteContent,
        // The text as last seen on the server (null: never saved), and the
        // version it belongs to.
        var base: String?,
        var recordBase: String?,
        var version: Long?,
        var dirty: Boolean,
        var loaded: Boolean,
        var saveJob: Job? = null,
    ) {
        val onServer get() = version != null
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val serverLock = Mutex()
    private val entries = LinkedHashMap<String, Entry>()
    private var folders = setOf<String>()
    private val opening = HashMap<String, Job>()
    private var pollJob: Job? = null

    private val _state = MutableStateFlow(VaultState())
    val state: StateFlow<VaultState> = _state.asStateFlow()

    private fun emit(status: SyncStatus? = null) {
        _state.update {
            it.copy(
                status = status ?: if (entries.values.any { e -> e.dirty }) SyncStatus.Saving else it.status,
                paths = entries.keys.sortedWith(String.CASE_INSENSITIVE_ORDER),
                folders = folders,
            )
        }
    }

    private fun notice(text: String?) = _state.update { it.copy(notice = text) }

    fun dismissNotice() = notice(null)

    // ---- Reading ----

    // Lists the vault again and picks up changes made elsewhere.
    suspend fun refresh() {
        try {
            serverLock.withLock { pull() }
            emit(if (entries.values.any { it.dirty }) SyncStatus.Saving else SyncStatus.Synced)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            emit(SyncStatus.Offline)
        }
    }

    // Checks every 30 seconds while the app is in front.
    fun startPolling() {
        if (pollJob?.isActive == true) return
        pollJob = scope.launch {
            while (isActive) {
                refresh()
                delay(POLL_MS)
            }
        }
    }

    fun stopPolling() {
        pollJob?.cancel()
        pollJob = null
    }

    private suspend fun pull() {
        val listing = VaultApi.listVault()
        val remote = listing.notes.associate { it.path to it.version }

        for ((path, version) in remote) {
            val entry = entries[path]
            if (entry == null) entries[path] = stub(version)
            else if (!entry.loaded && entry.version != version) entry.version = version
        }

        val changed = remote.filter { (path, version) -> entries[path]!!.let { it.loaded && it.version != version } }
        for (path in changed.keys) {
            val stored = try {
                VaultApi.readNote(path)
            } catch (_: NotFoundException) {
                continue // deleted since the listing
            }
            val entry = entries[path] ?: continue
            when {
                stored.body == entry.base && stored.record == entry.recordBase -> entry.version = stored.version
                !entry.dirty -> replaceFromServer(path, stored)
                stored.body == entry.content.body -> {
                    entry.base = stored.body
                    entry.recordBase = stored.record
                    entry.version = stored.version
                }
                stored.body != entry.base -> keepBoth(path, stored)
                else -> {
                    entry.recordBase = stored.record
                    entry.version = stored.version
                }
            }
        }

        for ((path, entry) in entries.toList()) {
            if (path in remote || !entry.onServer) continue
            if (entry.dirty) {
                // Deleted elsewhere while being edited here: the edits win.
                entry.base = null
                entry.recordBase = null
                entry.version = null
            } else {
                entries.remove(path)
            }
        }
        folders = listing.folders.toSet()
    }

    private suspend fun build(stored: StoredNote): Entry {
        val loaded = withContext(Dispatchers.Default) { NoteRecord.load(stored.body, stored.record) }
        return Entry(loaded.content, stored.body, stored.record, stored.version, dirty = loaded.migrate, loaded = true)
    }

    private suspend fun replaceFromServer(path: String, stored: StoredNote) {
        entries[path]?.saveJob?.cancel()
        entries[path] = build(stored)
        if (entries[path]!!.dirty) scheduleSave(path, 0)
        _state.update { it.copy(revisions = it.revisions + (path to (it.revisions[path] ?: 0) + 1)) }
    }

    private fun keepBoth(path: String, stored: StoredNote) {
        val local = entries[path]!!
        val copy = uniquePath("${path.removeSuffix(NOTE_EXT)} (conflict ${timestamp()})$NOTE_EXT")
        entries[copy] = Entry(local.content, null, null, null, dirty = true, loaded = true)
        scope.launch {
            replaceFromServer(path, stored)
            emit()
        }
        scheduleSave(copy, 0)
        notice("“${titleOf(path)}” was changed somewhere else while you were editing it. Your version was kept as “${titleOf(copy)}”.")
    }

    // Downloads a listed note (with its record) the first time it's opened.
    suspend fun open(path: String): NoteContent? {
        val entry = entries[path] ?: return null
        if (!entry.loaded) {
            val job = opening.getOrPut(path) {
                scope.launch {
                    try {
                        val current = entries[path]
                        if (current != null && !current.loaded) {
                            entries[path] = build(serverLock.withLock { VaultApi.readNote(path) })
                            emit()
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: NotFoundException) {
                        entries.remove(path) // deleted elsewhere
                        emit()
                    } catch (_: Exception) {
                        emit(SyncStatus.Offline) // stays unloaded; open() returns null
                    } finally {
                        opening.remove(path)
                    }
                }
            }
            job.join()
        }
        return entries[path]?.takeIf { it.loaded }?.content
    }

    fun isLoaded(path: String) = entries[path]?.loaded == true

    fun content(path: String): NoteContent? = entries[path]?.takeIf { it.loaded }?.content

    suspend fun search(query: String): List<SearchHit> = VaultApi.search(query)

    // ---- Saving ----

    fun update(path: String, content: NoteContent) {
        val entry = entries[path] ?: return
        entry.content = content
        if (!entry.dirty) {
            entry.dirty = true
            emit()
        }
        scheduleSave(path)
    }

    private fun scheduleSave(path: String, delayMs: Long = SAVE_DELAY_MS) {
        val entry = entries[path] ?: return
        entry.saveJob?.cancel()
        entry.saveJob = scope.launch {
            delay(delayMs)
            try {
                serverLock.withLock { flush(path) }
                emit(if (entries.values.any { it.dirty }) SyncStatus.Saving else SyncStatus.Synced)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                emit(SyncStatus.Offline)
                scheduleSave(path, RETRY_DELAY_MS)
            }
        }
    }

    private suspend fun flush(path: String) {
        val entry = entries[path] ?: return
        if (!entry.dirty) return
        val content = entry.content
        val record = NoteRecord.serialize(content)
        try {
            entry.version = VaultApi.saveNote(path, content.body, record, entry.version)
            entry.base = content.body
            entry.recordBase = record
        } catch (_: NoteChangedException) {
            val stored = try {
                VaultApi.readNote(path)
            } catch (_: NotFoundException) {
                null
            }
            when {
                stored == null -> {
                    entry.base = null
                    entry.recordBase = null
                    entry.version = null
                }
                stored.body == entry.base || stored.body == entry.content.body -> {
                    entry.version = stored.version
                    entry.recordBase = stored.record
                }
                else -> {
                    keepBoth(path, stored)
                    return
                }
            }
            scheduleSave(path, 0)
            return
        }
        // Typing during the save still needs saving.
        entry.dirty = NoteRecord.serialize(entry.content) != record
        if (entry.dirty) scheduleSave(path)
    }

    // Saves everything soon (the app is going to the background).
    fun flushAll() {
        for ((path, entry) in entries) if (entry.dirty) scheduleSave(path, 0)
    }

    // Saves everything now; false if something couldn't be saved.
    suspend fun flushNow(): Boolean {
        repeat(3) {
            val dirty = entries.filterValues { it.dirty }.keys.toList()
            if (dirty.isEmpty()) return true
            for (path in dirty) {
                entries[path]?.saveJob?.cancel()
                try {
                    serverLock.withLock { flush(path) }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    return false
                }
            }
        }
        return entries.values.none { it.dirty }
    }

    val hasUnsavedChanges get() = entries.values.any { it.dirty }

    // ---- Notes and folders ----

    fun exists(path: String) = path in entries

    fun uniquePath(path: String): String {
        if (path !in entries) return path
        val stem = path.removeSuffix(NOTE_EXT)
        var n = 2
        while ("$stem $n$NOTE_EXT" in entries) n++
        return "$stem $n$NOTE_EXT"
    }

    fun createNote(path: String): String {
        val p = uniquePath(path)
        entries[p] = Entry(NoteContent("", WritingStats(), emptyList()), null, null, null, dirty = true, loaded = true)
        emit()
        scheduleSave(p, 0)
        return p
    }

    suspend fun createFolder(path: String) {
        serverLock.withLock { VaultApi.createFolder(path) }
        folders = folders + path
        emit()
    }

    suspend fun renameNote(from: String, to: String) {
        if (from == to) return
        if (to in entries) throw AlreadyExistsException()
        val entry = entries[from] ?: return
        entry.saveJob?.cancel()
        if (entry.onServer) serverLock.withLock { VaultApi.moveNote(from, to) }
        entries.remove(from)
        entries[to] = entry
        _state.update { it.copy(revisions = it.revisions - from) }
        emit()
        if (entry.dirty) scheduleSave(to, 0)
    }

    suspend fun deleteNote(path: String) {
        val entry = entries[path] ?: return
        entry.saveJob?.cancel()
        if (entry.onServer) serverLock.withLock { VaultApi.deleteNotes(listOf(path)) }
        entries.remove(path)
        emit()
    }

    fun close() {
        scope.cancel()
    }

    private fun stub(version: Long) =
        Entry(NoteContent("", WritingStats(), emptyList()), null, null, version, dirty = false, loaded = false)

    companion object {
        const val NOTE_EXT = ".md"
        private const val SAVE_DELAY_MS = 800L
        private const val RETRY_DELAY_MS = 5000L
        private const val POLL_MS = 30_000L

        fun titleOf(path: String) = path.substringAfterLast('/').removeSuffix(NOTE_EXT).removeSuffix(".MD")

        fun parentOf(path: String) = path.substringBeforeLast('/', "")

        private fun timestamp(): String = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm"))

        // A name the server accepts for one path segment (see the path check
        // in supabase/vault.sql): no slashes, backslashes or control
        // characters, not starting with a dot.
        fun cleanName(name: String): String =
            name.trim().replace(Regex("[/\\\\\\p{Cntrl}]"), "-").trimStart('.').trim()
    }
}
