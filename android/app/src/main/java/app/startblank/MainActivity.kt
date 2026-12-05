package app.startblank

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.startblank.data.Backend
import app.startblank.data.Vault
import app.startblank.ui.EditorScreen
import app.startblank.ui.LocalPalette
import app.startblank.ui.Palettes
import app.startblank.ui.Prefs
import app.startblank.ui.SettingsScreen
import app.startblank.ui.SignInScreen
import app.startblank.ui.StartblankTheme
import app.startblank.ui.VaultScreen
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.status.SessionStatus

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = Prefs(applicationContext)
        val crashFile = StartblankApp.crashFile(application)
        val lastCrash = runCatching { crashFile.takeIf { it.exists() }?.readText() }.getOrNull()
        setContent {
            val palette = Palettes.getValue(prefs.theme)
            LaunchedEffect(palette) {
                val bar = if (palette.dark) SystemBarStyle.dark(palette.bg.toArgb())
                else SystemBarStyle.light(palette.bg.toArgb(), palette.fg.toArgb())
                enableEdgeToEdge(statusBarStyle = bar, navigationBarStyle = bar)
            }
            var crash by remember { mutableStateOf(lastCrash) }
            StartblankTheme(prefs.theme) {
                val report = crash
                if (report != null) {
                    CrashReport(report) {
                        crashFile.delete()
                        crash = null
                    }
                } else {
                    Root(prefs)
                }
            }
        }
    }
}

@Composable
private fun Root(prefs: Prefs) {
    val status by Backend.client.auth.sessionStatus.collectAsStateWithLifecycle()
    val palette = LocalPalette.current
    Box(Modifier.fillMaxSize().background(palette.bg)) {
        when (val s = status) {
            is SessionStatus.Initializing -> Unit
            is SessionStatus.NotAuthenticated -> SignInScreen()
            is SessionStatus.Authenticated -> Signed(prefs, s.session.user?.id ?: "", s.session.user?.email)
            is SessionStatus.RefreshFailure -> {
                // Offline with an expired token: keep writing; saves retry.
                val user = Backend.client.auth.currentUserOrNull()
                if (user != null) Signed(prefs, user.id, user.email) else SignInScreen()
            }
        }
    }
}

@Composable
private fun Signed(prefs: Prefs, userId: String, email: String?) {
    val vault = remember(userId) { Vault() }
    DisposableEffect(vault) {
        // Save when the app leaves the screen; look for changes when it's back.
        val observer = object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) = vault.startPolling()
            override fun onStop(owner: LifecycleOwner) {
                vault.stopPolling()
                vault.flushAll()
            }
        }
        val lifecycle = ProcessLifecycleOwner.get().lifecycle
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            vault.close()
        }
    }
    val state by vault.state.collectAsStateWithLifecycle()

    // "" the vault, "note:<path>" a note, "settings".
    var screen by rememberSaveable(userId) { mutableStateOf("") }
    BackHandler(enabled = screen.isNotEmpty()) { screen = "" }

    when {
        screen.startsWith("note:") -> {
            val path = screen.removePrefix("note:")
            EditorScreen(
                vault = vault,
                state = state,
                path = path,
                prefs = prefs,
                onBack = { screen = "" },
                onRenamed = { screen = "note:$it" },
            )
        }
        screen == "settings" -> SettingsScreen(
            prefs = prefs,
            email = email,
            vault = vault,
            onSignOut = { Backend.client.auth.signOut() },
            onBack = { screen = "" },
        )
        else -> VaultScreen(vault, state, onOpen = { screen = "note:$it" }, onSettings = { screen = "settings" })
    }
}
