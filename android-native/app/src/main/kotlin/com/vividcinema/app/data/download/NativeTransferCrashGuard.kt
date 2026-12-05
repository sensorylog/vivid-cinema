package com.vividcinema.app.data.download

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.UUID

/**
 * Persisted one-shot guard for native libtorrent startup/recovery.
 *
 * A process death during JNI initialization must not cause the next process to
 * replay the same native operation indefinitely. Token-checking the delayed clear
 * prevents an older stability timer from clearing a newer restore attempt's guard.
 */
internal object NativeTransferCrashGuard {
    private const val PREFERENCES = "native-download-recovery"
    private const val KEY_ARMED = "native_transfer_start_guard"
    private const val KEY_TOKEN = "native_transfer_start_guard_token"
    private const val STABILITY_WINDOW_MS = 30_000L
    @Volatile private var skipAutomaticRestoreForProcess = false

    /**
     * Every automatic restore entry point must consult this, not just the first one.
     * If Activity startup consumes a crash marker, a JobService started moments later
     * must not replay the same native restore in that same process.
     */
    @Synchronized
    fun shouldSkipAutomaticRestore(context: Context): Boolean {
        if (skipAutomaticRestoreForProcess) return true
        val prefs = preferences(context)
        val armed = prefs.getBoolean(KEY_ARMED, false)
        if (armed) {
            prefs.edit().remove(KEY_ARMED).remove(KEY_TOKEN).commit()
            skipAutomaticRestoreForProcess = true
        }
        return armed
    }

    @Synchronized
    fun arm(context: Context) {
        // A fresh user-initiated enqueue/resume is an explicit retry and may clear
        // this process's one-shot automatic-restore suppression.
        skipAutomaticRestoreForProcess = false
        val prefs = preferences(context)
        val token = UUID.randomUUID().toString()
        prefs.edit().putBoolean(KEY_ARMED, true).putString(KEY_TOKEN, token).commit()
        Handler(Looper.getMainLooper()).postDelayed({
            synchronized(this) {
                val current = preferences(context).getString(KEY_TOKEN, null)
                if (current == token) {
                    preferences(context).edit().remove(KEY_ARMED).remove(KEY_TOKEN).apply()
                }
            }
        }, STABILITY_WINDOW_MS)
    }

    @Synchronized
    fun clear(context: Context) {
        preferences(context).edit().remove(KEY_ARMED).remove(KEY_TOKEN).commit()
    }

    private fun preferences(context: Context) =
        context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
}
