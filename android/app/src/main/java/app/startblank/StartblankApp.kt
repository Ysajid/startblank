package app.startblank

import android.app.Application
import android.os.Build
import java.io.File
import java.time.LocalDateTime

// Keeps the last crash on the phone, so the next launch can show it and the
// writer can share it (CrashReport.kt). Nothing is sent anywhere by itself.
class StartblankApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val file = crashFile(this)
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching {
                file.writeText(
                    buildString {
                        appendLine("startblank ${BuildConfig.VERSION_NAME} (${BuildConfig.BUILD_TYPE})")
                        appendLine("Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT}), ${Build.MANUFACTURER} ${Build.MODEL}")
                        appendLine("At ${LocalDateTime.now()}, thread ${thread.name}")
                        appendLine()
                        append(error.stackTraceToString())
                    },
                )
            }
            previous?.uncaughtException(thread, error)
        }
    }

    companion object {
        fun crashFile(app: Application) = File(app.filesDir, "last-crash.txt")
    }
}
