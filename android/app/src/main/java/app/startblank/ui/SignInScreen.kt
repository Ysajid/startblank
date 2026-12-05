package app.startblank.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.startblank.data.Backend
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.exception.AuthRestException
import io.github.jan.supabase.auth.providers.builtin.Email
import kotlinx.coroutines.launch

@Composable
fun SignInScreen() {
    val palette = LocalPalette.current
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun submit() {
        if (busy || email.isBlank() || password.isEmpty()) return
        busy = true
        message = null
        scope.launch {
            try {
                val auth = Backend.client.auth
                if (creating) {
                    auth.signUpWith(Email) {
                        this.email = email.trim()
                        this.password = password
                    }
                    if (auth.currentSessionOrNull() == null) {
                        message = "Check your email to confirm your account, then sign in."
                        creating = false
                    }
                } else {
                    auth.signInWith(Email) {
                        this.email = email.trim()
                        this.password = password
                    }
                }
            } catch (e: AuthRestException) {
                message = authMessage("${e.error} ${e.description}")
            } catch (_: Exception) {
                message = "Couldn't reach startblank. Are you online?"
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(palette.bg)
            .safeDrawingPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("startblank", fontFamily = FontFamily.Monospace, fontSize = 30.sp, color = palette.fg)
            Text("It takes a human to think.", color = palette.fgMuted, fontFamily = FontFamily.Serif, fontSize = 16.sp)
            OutlinedTextField(
                value = email,
                onValueChange = { email = it },
                label = { Text("Email") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Password") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { submit() }),
                modifier = Modifier.fillMaxWidth(),
            )
            message?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 14.sp) }
            Button(onClick = ::submit, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                Text(if (busy) "…" else if (creating) "Create account" else "Sign in")
            }
            TextButton(onClick = { creating = !creating; message = null }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Text(if (creating) "I have an account" else "Create an account")
            }
        }
    }
}

// Supabase's error codes, in words.
private fun authMessage(raw: String): String = when {
    "invalid_credentials" in raw || "Invalid login" in raw -> "Wrong email or password."
    "email_not_confirmed" in raw -> "Confirm your email first: open the link we sent you, then sign in."
    "user_already_exists" in raw || "already registered" in raw -> "There's already an account with this email. Sign in instead."
    "weak_password" in raw -> "Choose a longer password (at least 6 characters)."
    "over_email_send_rate_limit" in raw || "rate limit" in raw -> "Too many tries. Wait a minute and try again."
    "validation_failed" in raw || "invalid format" in raw -> "That email address doesn't look right."
    else -> "Couldn't sign in. Try again."
}
