package app.startblank.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily

// The web app's palettes (src/index.css).
@Immutable
data class Palette(
    val bg: Color,
    val surface: Color,
    val fg: Color,
    val fgMuted: Color,
    val rule: Color,
    val accent: Color,
    val accentFg: Color,
    val dark: Boolean,
)

val Palettes = mapOf(
    ThemeName.Light to Palette(Color(0xFFFBFAF6), Color(0xFFF1EEE5), Color(0xFF1E2126), Color(0xFF63666D), Color(0x241E2126), Color(0xFF1F7A3D), Color(0xFFFBFAF6), false),
    ThemeName.Dark to Palette(Color(0xFF0A0A0A), Color(0xFF161616), Color(0xFFE8E6E1), Color(0xFF9A9A9F), Color(0x24E8E6E1), Color(0xFF30D158), Color(0xFF0A0A0A), true),
    ThemeName.Sepia to Palette(Color(0xFFF1E7D2), Color(0xFFE8DAC0), Color(0xFF40301F), Color(0xFF8A7458), Color(0x2E40301F), Color(0xFF2E6B39), Color(0xFFF1E7D2), false),
)

val LocalPalette = staticCompositionLocalOf { Palettes.getValue(ThemeName.Light) }

fun FontName.family(): FontFamily = when (this) {
    FontName.Serif -> FontFamily.Serif
    FontName.Sans -> FontFamily.SansSerif
    FontName.Mono -> FontFamily.Monospace
}

private fun scheme(p: Palette): ColorScheme {
    val base = if (p.dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = p.accent,
        onPrimary = p.accentFg,
        secondary = p.accent,
        onSecondary = p.accentFg,
        background = p.bg,
        onBackground = p.fg,
        surface = p.bg,
        onSurface = p.fg,
        surfaceVariant = p.surface,
        onSurfaceVariant = p.fgMuted,
        surfaceContainer = p.surface,
        surfaceContainerHigh = p.surface,
        surfaceContainerHighest = p.surface,
        surfaceContainerLow = p.bg,
        surfaceContainerLowest = p.bg,
        primaryContainer = p.surface,
        onPrimaryContainer = p.fg,
        secondaryContainer = p.surface,
        onSecondaryContainer = p.fg,
        outline = p.fgMuted,
        outlineVariant = p.rule,
        error = if (p.dark) Color(0xFFFF6961) else Color(0xFFB3261E),
    )
}

@Composable
fun StartblankTheme(theme: ThemeName, content: @Composable () -> Unit) {
    val palette = Palettes.getValue(theme)
    androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides palette) {
        MaterialTheme(colorScheme = scheme(palette), content = content)
    }
}
