package app.startblank.data

import io.github.jan.supabase.exceptions.RestException
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Calls into supabase/vault.sql, mirroring the web app's
// src/lib/vaultStorage.ts. Note text is only ever written through
// save_note(), which refuses a save based on an outdated version.

@Serializable
data class ListedNote(val path: String, val version: Long)

@Serializable
data class Listing(val notes: List<ListedNote>, val folders: List<String>)

@Serializable
data class StoredNote(val body: String, val record: String? = null, val version: Long)

@Serializable
data class SearchHit(val path: String, val title: String, val excerpt: String)

// Something else (another device, an agent) changed the note first.
class NoteChangedException(path: String) : Exception(path)
class NotFoundException(message: String) : Exception(message)
class AlreadyExistsException : Exception("Something with that name already exists.")

object VaultApi {
    private val db get() = Backend.client.postgrest

    // PostgREST answers a unique violation (23505) with 409 and our
    // functions' "not found" (P0002) with 404; the messages are vault.sql's.
    private inline fun <T> mapped(block: () -> T): T = try {
        block()
    } catch (e: RestException) {
        val text = "${e.error} ${e.description}".lowercase()
        when {
            e.statusCode == 409 || "destination exists" in text || "duplicate key" in text -> throw AlreadyExistsException()
            e.statusCode == 404 || "not found" in text -> throw NotFoundException(e.error)
            else -> throw e
        }
    }

    suspend fun listVault(): Listing = mapped { db.rpc("list_vault").decodeAs<Listing>() }

    suspend fun readNote(path: String): StoredNote = mapped {
        db.from("notes").select(Columns.list("body", "record", "version")) {
            filter { eq("path", path) }
        }.decodeSingleOrNull<StoredNote>() ?: throw NotFoundException(path)
    }

    // The new version; throws NoteChangedException if the note isn't at
    // `baseVersion` any more (null: only if it doesn't exist yet).
    suspend fun saveNote(path: String, body: String, record: String, baseVersion: Long?): Long = mapped {
        val result = db.rpc(
            "save_note",
            buildJsonObject {
                put("p_path", path)
                put("p_body", body)
                put("p_record", record)
                put("p_base_version", baseVersion)
            },
        )
        result.data.trim().toLongOrNull() ?: throw NoteChangedException(path)
    }

    suspend fun moveNote(from: String, to: String) = mapped {
        db.rpc("move_note", buildJsonObject { put("p_from", from); put("p_to", to) })
        Unit
    }

    suspend fun deleteNotes(paths: List<String>) = mapped {
        if (paths.isNotEmpty()) db.from("notes").delete { filter { isIn("path", paths) } }
        Unit
    }

    suspend fun createFolder(path: String) = mapped {
        db.from("folders").upsert(buildJsonObject { put("path", path) }) {
            onConflict = "owner_id,path"
            ignoreDuplicates = true
        }
        Unit
    }

    suspend fun search(query: String): List<SearchHit> = mapped {
        db.rpc("search_notes", buildJsonObject { put("p_query", query) }).decodeList<SearchHit>()
    }
}
