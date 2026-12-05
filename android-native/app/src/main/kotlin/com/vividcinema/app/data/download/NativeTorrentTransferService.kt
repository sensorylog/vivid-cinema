package com.vividcinema.app.data.download

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Owns the native transfer session while user-started downloads are active.
 * The UI and service share a single process-wide NativeTorrentEngine.
 */
class NativeTorrentTransferService : Service() {
    private lateinit var engine: NativeTorrentEngine
    private lateinit var workerThread: HandlerThread
    private lateinit var handler: Handler
    private val refreshTask = object : Runnable {
        override fun run() {
            if (!::engine.isInitialized) return
            val jobs = runCatching { engine.snapshots() }
                .onFailure { android.util.Log.e("VividDownloads", "Transfer monitor could not read native torrent state; keeping the service alive", it) }
                .getOrElse {
                    handler.postDelayed(this, REFRESH_INTERVAL_MS * 3)
                    return
                }
            val active = jobs.filter { it.status in ACTIVE_STATES }
            if (active.isEmpty()) {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return
            }
            publishNotification(active)
            handler.postDelayed(this, REFRESH_INTERVAL_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        engine = NativeTorrentEngineProvider.get(applicationContext)
        workerThread = HandlerThread("vivid-native-transfer-monitor").apply { start() }
        handler = Handler(workerThread.looper)
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification("Preparing your downloads", 0, 0))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        handler.removeCallbacks(refreshTask)
        handler.post {
            // The repository has already attached the session before starting this
            // monitor. Do not recreate libtorrent from a sticky service after a native
            // crash; the app-level recovery guard leaves the queue available for retry.
            refreshTask.run()
        }
        // A process restart must not silently replay a native transfer that may have
        // caused the previous process to die. The saved queue is restored on next
        // explicit app recovery instead.
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTimeout(startId: Int, fgsType: Int) {
        // Android 15+ can stop a data-sync foreground service after its time budget.
        // Preserve the partial files and fast-resume state, then wait for the user
        // to reopen Vivid and explicitly continue.
        if (::engine.isInitialized) {
            // Keep this as a system interruption, not a user pause. Android 14+
            // may still accept a user-initiated transfer job after the dataSync
            // foreground-service budget expires.
            engine.pauseAllForSystemStop()
            if (Build.VERSION.SDK_INT >= 34) {
                NativeTorrentTransferJobService.schedule(applicationContext)
            }
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
    }

    override fun onDestroy() {
        if (::handler.isInitialized) handler.removeCallbacksAndMessages(null)
        if (::workerThread.isInitialized) workerThread.quitSafely()
        super.onDestroy()
    }

    private fun publishNotification(active: List<NativeTorrentEngine.TransferSnapshot>) {
        val current = active.first()
        val totalProgress = active.map { it.progress }.average().toInt().coerceIn(0, 100)
        val description = if (active.size == 1) {
            current.title + " · " + if (current.totalBytes > 0) current.progress.toString() + "%" else "Preparing"
        } else {
            active.size.toString() + " downloads in progress · " + totalProgress + "%"
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(description, totalProgress, active.size))
    }

    private fun buildNotification(text: String, progress: Int, activeCount: Int): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Vivid Cinema downloads")
            .setContentText(text)
            .setOnlyAlertOnce(true)
            .setOngoing(activeCount > 0)
            .setProgress(100, progress, progress == 0)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .build()

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Vivid downloads", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    companion object {
        private const val CHANNEL_ID = "vivid_native_transfers"
        private const val NOTIFICATION_ID = 7402
        private const val REFRESH_INTERVAL_MS = 1_500L
        private val ACTIVE_STATES = setOf("queued", "preparing", "verifying", "downloading")
    }
}
