package app.startblank.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.startblank.data.Vault
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(prefs: Prefs, email: String?, vault: Vault, onSignOut: suspend () -> Unit, onBack: () -> Unit) {
    val palette = LocalPalette.current
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<String?>(null) }

    Scaffold(
        containerColor = palette.bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.bg),
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
                title = { Text("Settings") },
            )
        },
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Label("Theme")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ThemeName.entries.forEach {
                    FilterChip(selected = prefs.theme == it, onClick = { prefs.theme = it }, label = { Text(it.name) })
                }
            }
            Label("Writing font")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FontName.entries.forEach {
                    FilterChip(selected = prefs.font == it, onClick = { prefs.font = it }, label = { Text(it.label, fontFamily = it.family()) })
                }
            }
            Text(
                "It takes a human to think. The quick brown fox jumps over the lazy dog.",
                fontFamily = prefs.font.family(),
                fontSize = 18.sp,
                color = palette.fg,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Highlight pasted text", color = palette.fg)
                    Text(
                        "Marks text that wasn't typed here. It counts toward the Blank Score either way.",
                        color = palette.fgMuted,
                        fontSize = 13.sp,
                    )
                }
                Switch(checked = prefs.highlightPasted, onCheckedChange = { prefs.highlightPasted = it })
            }
            HorizontalDivider(color = palette.rule)
            Label("Account")
            Text(email ?: "", color = palette.fg)
            Text("Profile, publishing, the assistant and agent access are on the web app for now.", color = palette.fgMuted, fontSize = 13.sp)
            message?.let { Text(it, color = palette.fg, fontSize = 14.sp) }
            OutlinedButton(onClick = {
                scope.launch {
                    if (vault.flushNow()) onSignOut()
                    else message = "Some notes haven't been saved yet. Get online first, so nothing is lost."
                }
            }, modifier = Modifier.fillMaxWidth()) { Text("Sign out") }
        }
    }
}

@Composable
private fun Label(text: String) {
    Text(text.uppercase(), fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = LocalPalette.current.fgMuted)
}
