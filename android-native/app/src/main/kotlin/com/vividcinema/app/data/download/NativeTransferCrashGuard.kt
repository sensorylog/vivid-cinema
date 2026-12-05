package com.vividcinema.app.data.download

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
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
        val previousCrashReason = recentCrashExitReason(context)
        if (armed || previousCrashReason != null) {
            prefs.edit().remove(KEY_ARMED).remove(KEY_TOKEN).commit()
            skipAutomaticRestoreForProcess = true
            android.util.Log.w(
                "VividDownloads",
                "Skipping automatic native restore after an interrupted start or previous process crash; exitReason=$previousCrashReason"
            )
            return true
        }
        return false
    }

    /**
     * The short-lived marker protects the immediate startup window. ApplicationExitInfo
     * extends protection to native/Java crashes that happen later during a transfer,
     * without treating ordinary low-memory process death as a crash.
     */
    private fun recentCrashExitReason(context: Context): Int? {
        if (Build.VERSION.SDK_INT < 30) return null
        return runCatching {
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return@runCatching null
            val latestExit = manager.getHistoricalProcessExitReasons(context.packageName, 0, 1)
                .firstOrNull() ?: return@runCatching null
            latestExit.reason.takeIf {
                it == ApplicationExitInfo.REASON_CRASH ||
                    it == ApplicationExitInfo.REASON_CRASH_NATIVE ||
                    it == ApplicationExitInfo.REASON_ANR
            }
        }.onFailure {
            android.util.Log.w("VividDownloads", "Could not inspect the previous process exit reason", it)
        }.getOrNull()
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
