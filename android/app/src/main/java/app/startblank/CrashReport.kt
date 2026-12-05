package app.startblank

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.startblank.ui.LocalPalette

// Shown on the launch after a crash: what went wrong, to share with
// whoever is fixing it, or to dismiss.
@Composable
fun CrashReport(report: String, onDismiss: () -> Unit) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    Column(
        Modifier.fillMaxSize().background(palette.bg).safeDrawingPadding().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("startblank closed unexpectedly last time", color = palette.fg, fontSize = 20.sp)
        Text(
            "Share this report so the problem can be fixed. It holds the error and your phone's model, not your notes.",
            color = palette.fgMuted,
            fontSize = 14.sp,
        )
        Box(
            Modifier.weight(1f).fillMaxWidth().background(palette.surface).padding(12.dp)
                .verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()),
        ) {
            Text(report, color = palette.fg, fontFamily = FontFamily.Monospace, fontSize = 11.sp, lineHeight = 15.sp)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Button(onClick = {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, "startblank crash report")
                    putExtra(Intent.EXTRA_TEXT, report)
                }
                context.startActivity(Intent.createChooser(send, "Share crash report"))
            }) { Text("Share") }
            TextButton(onClick = onDismiss) { Text("Dismiss", color = palette.fgMuted) }
        }
    }
}
