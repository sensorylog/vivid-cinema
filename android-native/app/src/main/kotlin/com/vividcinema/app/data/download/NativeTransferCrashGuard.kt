package com.vividcinema.app.data.download

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Base64
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * Persisted one-shot guard for native libtorrent startup/recovery.
 *
 * A process death during JNI initialization must not cause the next process to
 * replay the same native operation indefinitely. Token-checking the delayed clear
 * prevents an older stability timer from clearing a newer restore attempt's guard.
 *
 * Android's ApplicationExitInfo is also captured on the next launch. The native
 * trace is bounded and stored locally so the user can share real crash evidence
 * instead of us guessing which JNI operation caused the process death.
 */
internal object NativeTransferCrashGuard {
    private const val PREFERENCES = "native-download-recovery"
    private const val KEY_ARMED = "native_transfer_start_guard"
    private const val KEY_TOKEN = "native_transfer_start_guard_token"
    private const val KEY_PROCESS_PID = "native_transfer_start_guard_pid"
    private const val KEY_LAST_HANDLED_EXIT = "native_transfer_last_handled_exit"
    private const val KEY_LAST_CRASH_REPORT = "native_transfer_last_crash_report"
    private const val STABILITY_WINDOW_MS = 30_000L
    private const val MAX_TRACE_BYTES = 24 * 1024
    private data class PreviousCrash(val reason: Int, val timestamp: Long, val description: String?)
    @Volatile private var skipAutomaticRestoreForProcess = false
    private var interruptedTransfersMarked = false

    private fun markInterruptedTransfersOnce(mark: () -> Unit) {
        if (interruptedTransfersMarked) return
        runCatching { mark() }
            .onSuccess { interruptedTransfersMarked = true }
            .onFailure { android.util.Log.e("VividDownloads", "Could not mark interrupted transfers for manual retry", it) }
    }

    /**
     * Every automatic restore entry point must consult this, not just the first one.
     * If Activity startup consumes a crash marker, a JobService started moments later
     * must not replay the same native restore in that same process.
     */
    @Synchronized
    fun shouldSkipAutomaticRestore(context: Context, markInterruptedTransfers: () -> Unit): Boolean {
        if (skipAutomaticRestoreForProcess) {
            markInterruptedTransfersOnce(markInterruptedTransfers)
            return true
        }
        val prefs = preferences(context)
        val armed = prefs.getBoolean(KEY_ARMED, false)
        val armedProcessId = prefs.getInt(KEY_PROCESS_PID, -1)
        val interruptedStart = armed && armedProcessId != Process.myPid()
        val previousCrash = recentCrashExit(context)
        if (interruptedStart || previousCrash != null) {
            val editor = prefs.edit().remove(KEY_ARMED).remove(KEY_TOKEN).remove(KEY_PROCESS_PID)
            if (previousCrash != null) editor.putLong(KEY_LAST_HANDLED_EXIT, previousCrash.timestamp)
            editor.commit()
            skipAutomaticRestoreForProcess = true
            markInterruptedTransfersOnce(markInterruptedTransfers)
            android.util.Log.w(
                "VividDownloads",
                "Skipping automatic native restore after an interrupted start or previous process crash; exitReason=${previousCrash?.reason}, description=${previousCrash?.description}"
            )
            return true
        }
        return false
    }

    /**
     * A user can tap Download before the startup recovery thread gets scheduled.
     * Consume the same crash marker and pause the old queue atomically with the
     * restore guard, so startup cannot race in and replay the failing transfer.
     */
    @Synchronized
    fun prepareForExplicitRetry(context: Context, markInterruptedTransfers: () -> Unit): Boolean {
        if (skipAutomaticRestoreForProcess) {
            markInterruptedTransfersOnce(markInterruptedTransfers)
            return true
        }
        val prefs = preferences(context)
        val armed = prefs.getBoolean(KEY_ARMED, false)
        val armedProcessId = prefs.getInt(KEY_PROCESS_PID, -1)
        val interruptedStart = armed && armedProcessId != Process.myPid()
        val previousCrash = recentCrashExit(context)
        if (!interruptedStart && previousCrash == null) return false
        val editor = prefs.edit().remove(KEY_ARMED).remove(KEY_TOKEN).remove(KEY_PROCESS_PID)
        if (previousCrash != null) editor.putLong(KEY_LAST_HANDLED_EXIT, previousCrash.timestamp)
        editor.commit()
        skipAutomaticRestoreForProcess = true
        markInterruptedTransfersOnce(markInterruptedTransfers)
        return true
    }

    /**
     * Capture only crash/ANR exits. Ordinary low-memory process reclamation is not
     * treated as a crash and does not suppress recovery.
     */
    private fun recentCrashExit(context: Context): PreviousCrash? {
        if (Build.VERSION.SDK_INT < 30) return null
        return runCatching {
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                ?: return@runCatching null
            val prefs = preferences(context)
            val lastHandled = prefs.getLong(KEY_LAST_HANDLED_EXIT, 0L)
            // The newest process exit may be a normal close after an earlier crash.
            // Find the newest unhandled crash/ANR in the retained history instead of
            // overlooking its native trace because a later exit was non-fatal.
            val latestExit = manager.getHistoricalProcessExitReasons(context.packageName, 0, 10)
                .firstOrNull { exit ->
                    exit.processName == context.packageName &&
                        exit.timestamp > lastHandled &&
                        (exit.reason == ApplicationExitInfo.REASON_CRASH ||
                            exit.reason == ApplicationExitInfo.REASON_CRASH_NATIVE ||
                            exit.reason == ApplicationExitInfo.REASON_ANR)
                } ?: return@runCatching null
            run {
                val trace = runCatching {
                    latestExit.traceInputStream?.use { input ->
                        val output = ByteArrayOutputStream()
                        val buffer = ByteArray(4096)
                        var remaining = MAX_TRACE_BYTES
                        while (remaining > 0) {
                            val count = input.read(buffer, 0, minOf(buffer.size, remaining))
                            if (count <= 0) break
                            output.write(buffer, 0, count)
                            remaining -= count
                        }
                        output.toByteArray()
                    }
                }.getOrNull()
                val reasonLabel = when (latestExit.reason) {
                    ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash"
                    ApplicationExitInfo.REASON_CRASH -> "java_crash"
                    ApplicationExitInfo.REASON_ANR -> "anr"
                    else -> "other"
                }
                val version = runCatching {
                    context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
                }.getOrDefault("unknown")
                val report = buildString {
                    appendLine("Vivid Cinema Android crash diagnostics")
                    appendLine("reason=$reasonLabel")
                    appendLine("reason_code=${latestExit.reason}")
                    appendLine("timestamp_local=${SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS", Locale.US).format(Date(latestExit.timestamp))}")
                    appendLine("description=${latestExit.description.orEmpty().replace('\n', ' ').take(2000)}")
                    appendLine("app_version=$version")
                    appendLine("android_release=${Build.VERSION.RELEASE}")
                    appendLine("android_sdk=${Build.VERSION.SDK_INT}")
                    appendLine("page_size_bytes=${runCatching { android.system.Os.sysconf(android.system.OsConstants._SC_PAGESIZE) }.getOrDefault(-1L)}")
                    appendLine("manufacturer=${Build.MANUFACTURER}")
                    appendLine("device_model=${Build.MODEL}")
                    appendLine("abis=${Build.SUPPORTED_ABIS.joinToString(",")}")
                    appendLine("pid=${latestExit.pid}")
                    appendLine("trace_bytes=${trace?.size ?: 0}")
                    appendLine("trace_encoding=base64")
                    append("trace_base64=")
                    append(trace?.takeIf { it.isNotEmpty() }?.let { Base64.getEncoder().encodeToString(it) } ?: "unavailable")
                }
                prefs.edit().putString(KEY_LAST_CRASH_REPORT, report).commit()
                PreviousCrash(latestExit.reason, latestExit.timestamp, latestExit.description)
            } else null
        }.onFailure {
            android.util.Log.w("VividDownloads", "Could not inspect the previous process exit reason", it)
        }.getOrNull()
    }

    fun diagnosticReport(context: Context): String? =
        preferences(context).getString(KEY_LAST_CRASH_REPORT, null)

    @Synchronized
    fun arm(context: Context) {
        // Explicit user work is started by its own enqueue/resume call. Keep any
        // one-shot automatic-restore suppression in place for the startup thread.
        val prefs = preferences(context)
        val token = UUID.randomUUID().toString()
        prefs.edit()
            .putBoolean(KEY_ARMED, true)
            .putString(KEY_TOKEN, token)
            .putInt(KEY_PROCESS_PID, Process.myPid())
            .commit()
        Handler(Looper.getMainLooper()).postDelayed({
            synchronized(this) {
                val current = preferences(context).getString(KEY_TOKEN, null)
                if (current == token) {
                    preferences(context).edit().remove(KEY_ARMED).remove(KEY_TOKEN).remove(KEY_PROCESS_PID).apply()
                }
            }
        }, STABILITY_WINDOW_MS)
    }

    @Synchronized
    fun clear(context: Context) {
        preferences(context).edit().remove(KEY_ARMED).remove(KEY_TOKEN).remove(KEY_PROCESS_PID).commit()
    }

    private fun preferences(context: Context) =
        context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
}
