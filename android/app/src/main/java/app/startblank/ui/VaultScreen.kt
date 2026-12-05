package app.startblank.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.startblank.data.AlreadyExistsException
import app.startblank.data.SearchHit
import app.startblank.data.SyncStatus
import app.startblank.data.Vault
import app.startblank.data.VaultState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private sealed interface Row {
    val path: String
    val depth: Int

    data class Folder(override val path: String, override val depth: Int, val open: Boolean) : Row
    data class Note(override val path: String, override val depth: Int) : Row
}

// Folders first, then notes, each sorted by name, like the web sidebar.
private fun rows(state: VaultState, expanded: Set<String>): List<Row> {
    val folders = HashSet(state.folders)
    for (p in state.paths) {
        var parent = Vault.parentOf(p)
        while (parent.isNotEmpty()) {
            folders += parent
            parent = Vault.parentOf(parent)
        }
    }
    val out = ArrayList<Row>()
    fun walk(folder: String, depth: Int) {
        folders.filter { Vault.parentOf(it) == folder }.sortedWith(String.CASE_INSENSITIVE_ORDER).forEach {
            val open = it in expanded
            out += Row.Folder(it, depth, open)
            if (open) walk(it, depth + 1)
        }
        state.paths.filter { Vault.parentOf(it) == folder }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { Vault.titleOf(it) })
            .forEach { out += Row.Note(it, depth) }
    }
    walk("", 0)
    return out
}

private fun join(folder: String, name: String) = if (folder.isEmpty()) name else "$folder/$name"

private sealed interface Dialog {
    data class NewNote(val folder: String) : Dialog
    data class NewFolder(val folder: String) : Dialog
    data class Rename(val path: String) : Dialog
    data class Delete(val path: String) : Dialog
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun VaultScreen(
    vault: Vault,
    state: VaultState,
    onOpen: (String) -> Unit,
    onSettings: () -> Unit,
) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    var expanded by remember { mutableStateOf(setOf<String>()) }
    var refreshing by remember { mutableStateOf(false) }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<SearchHit>?>(null) }
    var dialog by remember { mutableStateOf<Dialog?>(null) }
    var menuFor by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(query) {
        if (query.isBlank()) {
            hits = null
            return@LaunchedEffect
        }
        delay(250)
        hits = try {
            vault.search(query)
        } catch (_: Exception) {
            emptyList()
        }
    }

    Scaffold(
        containerColor = palette.bg,
        topBar = {
            if (searching) {
                val focus = remember { FocusRequester() }
                LaunchedEffect(Unit) { focus.requestFocus() }
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.bg),
                    navigationIcon = {
                        IconButton(onClick = { searching = false; query = "" }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, "Close search")
                        }
                    },
                    title = {
                        TextField(
                            value = query,
                            onValueChange = { query = it },
                            placeholder = { Text("Search notes") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = Color.Transparent,
                                unfocusedContainerColor = Color.Transparent,
                                focusedIndicatorColor = Color.Transparent,
                                unfocusedIndicatorColor = Color.Transparent,
                            ),
                            modifier = Modifier.fillMaxWidth().focusRequester(focus),
                        )
                    },
                    actions = {
                        if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Default.Close, "Clear") }
                    },
                )
            } else {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.bg),
                    title = { Text("startblank", fontFamily = FontFamily.Monospace, fontSize = 20.sp) },
                    actions = {
                        IconButton(onClick = { searching = true }) { Icon(Icons.Default.Search, "Search") }
                        IconButton(onClick = onSettings) { Icon(Icons.Default.Settings, "Settings") }
                    },
                )
            }
        },
        floatingActionButton = {
            if (!searching) {
                FloatingActionButton(onClick = { dialog = Dialog.NewNote("") }) { Icon(Icons.Default.Add, "New note") }
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            val status = when (state.status) {
                SyncStatus.Offline -> "Offline: changes are kept on this phone until you're back online."
                SyncStatus.Loading -> "Loading your notes…"
                else -> null
            }
            status?.let { Text(it, color = palette.fgMuted, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
            state.notice?.let { Notice(it) { vault.dismissNotice() } }
            error?.let { Notice(it) { error = null } }

            if (searching) {
                val list = hits
                LazyColumn(Modifier.fillMaxSize()) {
                    if (list != null && list.isEmpty()) {
                        item { Text("No notes match.", color = palette.fgMuted, modifier = Modifier.padding(16.dp)) }
                    }
                    items(list.orEmpty(), key = { it.path }) { hit ->
                        Column(
                            Modifier.fillMaxWidth().combinedClickable(onClick = { searching = false; query = ""; onOpen(hit.path) })
                                .padding(horizontal = 16.dp, vertical = 10.dp),
                        ) {
                            Text(hit.title, color = palette.fg, fontSize = 16.sp)
                            val folder = Vault.parentOf(hit.path)
                            if (folder.isNotEmpty()) Text(folder, color = palette.fgMuted, fontSize = 12.sp)
                            if (hit.excerpt.isNotBlank()) {
                                Text(hit.excerpt, color = palette.fgMuted, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        HorizontalDivider(color = palette.rule)
                    }
                }
            } else {
                PullToRefreshBox(
                    isRefreshing = refreshing,
                    onRefresh = {
                        scope.launch {
                            refreshing = true
                            vault.refresh()
                            refreshing = false
                        }
                    },
                    modifier = Modifier.fillMaxSize(),
                ) {
                    val list = rows(state, expanded)
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                        if (list.isEmpty() && state.status != SyncStatus.Loading) {
                            item {
                                Text(
                                    "No notes yet. Tap + to start one.",
                                    color = palette.fgMuted,
                                    fontFamily = FontFamily.Serif,
                                    modifier = Modifier.padding(24.dp),
                                )
                            }
                        }
                        items(list, key = { (if (it is Row.Folder) "d:" else "n:") + it.path }) { row ->
                            Box {
                                Row(
                                    Modifier.fillMaxWidth()
                                        .combinedClickable(
                                            onClick = {
                                                when (row) {
                                                    is Row.Folder -> expanded = if (row.open) expanded - row.path else expanded + row.path
                                                    is Row.Note -> onOpen(row.path)
                                                }
                                            },
                                            onLongClick = { menuFor = row.path },
                                        )
                                        .padding(start = (16 + row.depth * 18).dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    when (row) {
                                        is Row.Folder -> {
                                            Icon(
                                                if (row.open) Icons.Default.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                                                null,
                                                tint = palette.fgMuted,
                                            )
                                            Spacer(Modifier.width(6.dp))
                                            Text(row.path.substringAfterLast('/'), color = palette.fg, fontSize = 15.sp, fontFamily = FontFamily.Monospace)
                                        }
                                        is Row.Note -> {
                                            Spacer(Modifier.width(30.dp))
                                            Text(Vault.titleOf(row.path), color = palette.fg, fontSize = 16.sp, fontFamily = FontFamily.Serif, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                }
                                DropdownMenu(expanded = menuFor == row.path, onDismissRequest = { menuFor = null }) {
                                    when (row) {
                                        is Row.Folder -> {
                                            DropdownMenuItem(text = { Text("New note here") }, onClick = { menuFor = null; dialog = Dialog.NewNote(row.path) })
                                            DropdownMenuItem(text = { Text("New folder here") }, onClick = { menuFor = null; dialog = Dialog.NewFolder(row.path) })
                                        }
                                        is Row.Note -> {
                                            DropdownMenuItem(text = { Text("Rename") }, onClick = { menuFor = null; dialog = Dialog.Rename(row.path) })
                                            DropdownMenuItem(text = { Text("Delete") }, onClick = { menuFor = null; dialog = Dialog.Delete(row.path) })
                                        }
                                    }
                                }
                            }
                        }
                        item {
                            TextButton(onClick = { dialog = Dialog.NewFolder("") }, modifier = Modifier.padding(horizontal = 8.dp)) {
                                Text("+ New folder", color = palette.fgMuted)
                            }
                        }
                    }
                }
            }
        }
    }

    fun attempt(block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (e: AlreadyExistsException) {
                error = e.message
            } catch (_: Exception) {
                error = "Couldn't do that. Check your connection and try again."
            }
        }
    }

    when (val d = dialog) {
        is Dialog.NewNote -> NameDialog("New note", "Untitled", "Create", onDismiss = { dialog = null }) { name ->
            dialog = null
            val path = vault.createNote(join(d.folder, "$name${Vault.NOTE_EXT}"))
            if (d.folder.isNotEmpty()) expanded = expanded + d.folder
            onOpen(path)
        }
        is Dialog.NewFolder -> NameDialog("New folder", "", "Create", onDismiss = { dialog = null }) { name ->
            dialog = null
            attempt {
                vault.createFolder(join(d.folder, name))
                if (d.folder.isNotEmpty()) expanded = expanded + d.folder
            }
        }
        is Dialog.Rename -> NameDialog("Rename note", Vault.titleOf(d.path), "Rename", onDismiss = { dialog = null }) { name ->
            dialog = null
            attempt { vault.renameNote(d.path, join(Vault.parentOf(d.path), "$name${Vault.NOTE_EXT}")) }
        }
        is Dialog.Delete -> AlertDialog(
            onDismissRequest = { dialog = null },
            title = { Text("Delete “${Vault.titleOf(d.path)}”?") },
            text = { Text("It's removed from every device. This can't be undone here.") },
            confirmButton = {
                TextButton(onClick = { dialog = null; attempt { vault.deleteNote(d.path) } }) { Text("Delete") }
            },
            dismissButton = { TextButton(onClick = { dialog = null }) { Text("Cancel") } },
        )
        null -> Unit
    }
}

@Composable
fun Notice(text: String, onDismiss: () -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).background(palette.surface).padding(start = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, color = palette.fg, fontSize = 13.sp, modifier = Modifier.weight(1f).padding(vertical = 10.dp))
        IconButton(onClick = onDismiss) { Icon(Icons.Default.Close, "Dismiss", tint = palette.fgMuted) }
    }
}

// Asks for a note or folder name, cleaned to what the server accepts.
@Composable
fun NameDialog(title: String, initial: String, confirm: String, onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var name by remember { mutableStateOf(initial) }
    val clean = Vault.cleanName(name)
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { if (clean.isNotEmpty()) onConfirm(clean) }),
                modifier = Modifier.focusRequester(focus),
            )
        },
        confirmButton = { TextButton(enabled = clean.isNotEmpty(), onClick = { onConfirm(clean) }) { Text(confirm) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
