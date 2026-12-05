package app.startblank.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

enum class ThemeName { Light, Dark, Sepia }
enum class FontName(val label: String) { Serif("Serif"), Sans("Sans"), Mono("Mono") }

// Appearance settings, kept on this phone (as the web app keeps them per
// browser).
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("startblank", Context.MODE_PRIVATE)

    private var _theme by mutableStateOf(enumOr(sp.getString("theme", null), ThemeName.Light))
    private var _font by mutableStateOf(enumOr(sp.getString("font", null), FontName.Serif))
    private var _highlightPasted by mutableStateOf(sp.getBoolean("highlightPasted", true))

    var theme: ThemeName
        get() = _theme
        set(value) {
            _theme = value
            sp.edit().putString("theme", value.name).apply()
        }

    var font: FontName
        get() = _font
        set(value) {
            _font = value
            sp.edit().putString("font", value.name).apply()
        }

    var highlightPasted: Boolean
        get() = _highlightPasted
        set(value) {
            _highlightPasted = value
            sp.edit().putBoolean("highlightPasted", value).apply()
        }

    private companion object {
        inline fun <reified T : Enum<T>> enumOr(name: String?, fallback: T): T =
            enumValues<T>().firstOrNull { it.name == name } ?: fallback
    }
}
