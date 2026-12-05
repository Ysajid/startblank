package app.startblank.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.startblank.data.AlreadyExistsException
import app.startblank.data.Vault
import app.startblank.data.VaultState
import app.startblank.record.BlankScore
import app.startblank.record.Provenance
import app.startblank.record.TrackedText
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

// The text field asks the clipboard for its contents only when pasting
// (the text menu's Paste, or Ctrl+V), so wrapping it tells a paste apart
// from typing.
private class PasteAwareClipboard(private val inner: ClipboardManager, private val onPaste: () -> Unit) : ClipboardManager by inner {
    override fun getText(): AnnotatedString? {
        onPaste()
        return inner.getText()
    }

    override fun getClip(): ClipEntry? {
        onPaste()
        return inner.getClip()
    }
}

// Marks pasted characters (and text written outside startblank), like the
// web editor's highlighting.
private class PastedHighlight(private val tags: ByteArray, private val style: SpanStyle) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        if (tags.size != text.length) return TransformedText(text, OffsetMapping.Identity)
        val runs = Provenance.runs(tags).filter { it.isPasted }
        if (runs.isEmpty()) return TransformedText(text, OffsetMapping.Identity)
        val styled = buildAnnotatedString {
            append(text)
            runs.forEach { addStyle(style, it.start, it.start + it.length) }
        }
        return TransformedText(styled, OffsetMapping.Identity)
    }

    override fun equals(other: Any?) = other is PastedHighlight && other.tags === tags && other.style == style
    override fun hashCode() = System.identityHashCode(tags)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EditorScreen(
    vault: Vault,
    state: VaultState,
    path: String,
    prefs: Prefs,
    onBack: () -> Unit,
    onRenamed: (String) -> Unit,
) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    val revision = state.revisions[path] ?: 0
    var tracked by remember(path) { mutableStateOf<TrackedText?>(null) }
    var imported by remember(path) { mutableStateOf(false) }
    var value by remember(path) { mutableStateOf(TextFieldValue("")) }
    var failed by remember(path) { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var pendingPaste by remember { mutableStateOf(false) }

    // Load on open, and again when the note was replaced from the server.
    LaunchedEffect(path, revision) {
        failed = false
        val content = vault.open(path)
        if (content == null) {
            failed = !vault.exists(path) || !vault.isLoaded(path)
            return@LaunchedEffect
        }
        tracked = TrackedText.of(content)
        imported = content.imported
        val cursor = value.selection.end.coerceIn(0, content.body.length)
        value = TextFieldValue(content.body, androidx.compose.ui.text.TextRange(cursor))
    }

    val system = LocalClipboardManager.current
    val clipboard = remember(system) { PasteAwareClipboard(system) { pendingPaste = true } }

    Scaffold(
        containerColor = palette.bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.bg),
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back to notes") }
                },
                title = {
                    Text(
                        Vault.titleOf(path),
                        fontFamily = prefs.font.family(),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                },
                actions = {
                    tracked?.let { t ->
                        val label = if (imported) "Imported" else "Blank ${BlankScore.compute(t.stats, t.text.length).score.roundToInt()}"
                        Text(
                            label,
                            color = palette.accent,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp,
                            modifier = Modifier.padding(end = 4.dp),
                        )
                    }
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "More") }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(text = { Text("Rename") }, onClick = { menu = false; renaming = true })
                            DropdownMenuItem(text = { Text("Delete") }, onClick = { menu = false; deleting = true })
                        }
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding()) {
            error?.let { Notice(it) { error = null } }
            state.notice?.let { Notice(it) { vault.dismissNotice() } }
            val t = tracked
            when {
                failed -> Text(
                    "Couldn't open this note. Check your connection and try again.",
                    color = palette.fgMuted,
                    modifier = Modifier.padding(24.dp),
                )
                t == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                else -> {
                    val highlight = remember(t.tags, prefs.highlightPasted, palette) {
                        if (prefs.highlightPasted) PastedHighlight(t.tags, SpanStyle(background = palette.accent.copy(alpha = 0.16f)))
                        else VisualTransformation.None
                    }
                    CompositionLocalProvider(LocalClipboardManager provides clipboard) {
                        Box(
                            Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
                            contentAlignment = Alignment.TopCenter,
                        ) {
                            BasicTextField(
                                value = value,
                                onValueChange = { next ->
                                    val current = tracked ?: return@BasicTextField
                                    if (next.text != current.text) {
                                        val updated = current.change(next.text, next.selection.end, pasted = pendingPaste)
                                        pendingPaste = false
                                        tracked = updated
                                        vault.update(path, updated.content(imported))
                                    }
                                    value = next
                                },
                                textStyle = TextStyle(
                                    color = palette.fg,
                                    fontFamily = prefs.font.family(),
                                    fontSize = 18.sp,
                                    lineHeight = 29.sp,
                                ),
                                cursorBrush = SolidColor(palette.fg),
                                visualTransformation = highlight,
                                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                                modifier = Modifier
                                    .widthIn(max = 720.dp)
                                    .fillMaxWidth()
                                    .background(palette.bg)
                                    .padding(horizontal = 20.dp, vertical = 12.dp),
                                decorationBox = { inner ->
                                    if (value.text.isEmpty()) {
                                        Text("Start with a blank page.", color = palette.fgMuted, fontFamily = prefs.font.family(), fontSize = 18.sp)
                                    }
                                    inner()
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    if (renaming) {
        NameDialog("Rename note", Vault.titleOf(path), "Rename", onDismiss = { renaming = false }) { name ->
            renaming = false
            val to = Vault.parentOf(path).let { if (it.isEmpty()) "$name${Vault.NOTE_EXT}" else "$it/$name${Vault.NOTE_EXT}" }
            scope.launch {
                try {
                    vault.renameNote(path, to)
                    onRenamed(to)
                } catch (e: AlreadyExistsException) {
                    error = e.message
                } catch (_: Exception) {
                    error = "Couldn't rename. Check your connection and try again."
                }
            }
        }
    }
    if (deleting) {
        AlertDialog(
            onDismissRequest = { deleting = false },
            title = { Text("Delete “${Vault.titleOf(path)}”?") },
            text = { Text("It's removed from every device. This can't be undone here.") },
            confirmButton = {
                TextButton(onClick = {
                    deleting = false
                    scope.launch {
                        try {
                            vault.deleteNote(path)
                            onBack()
                        } catch (_: Exception) {
                            error = "Couldn't delete. Check your connection and try again."
                        }
                    }
                }) { Text("Delete") }
            },
            dismissButton = { TextButton(onClick = { deleting = false }) { Text("Cancel") } },
        )
    }
}
