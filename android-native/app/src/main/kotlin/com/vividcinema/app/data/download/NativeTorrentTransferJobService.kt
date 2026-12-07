package com.vividcinema.app.data.download

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import androidx.core.app.NotificationCompat

/**
 * Android 14+ user-initiated data-transfer job for user-started torrent downloads.
 * Older Android versions continue to use the foreground-service fallback.
 */
class NativeTorrentTransferJobService : JobService() {
    private var worker: HandlerThread? = null
    private var handler: Handler? = null
    @Volatile private var activeParams: JobParameters? = null

    override fun onStartJob(params: JobParameters): Boolean {
        activeJob = true
        activeParams = params
        createNotificationChannel()
        worker = HandlerThread("vivid-transfer-uidt").apply { start() }
        handler = Handler(worker!!.looper)
        if (Build.VERSION.SDK_INT >= 34) {
            setNotification(params, NOTIFICATION_ID, notification("Preparing your downloads"),
                JobService.JOB_END_NOTIFICATION_POLICY_REMOVE)
        }
        handler?.post {
            val engine = NativeTorrentEngineProvider.get(applicationContext)
            // Do nothing if this job was left behind after the queue became empty.
            if (!engine.hasActiveTransfers()) {
                activeJob = false
                jobFinished(params, false)
                stopWorker()
                return@post
            }

            // JobScheduler can restart this service in a fresh process, and it can
            // reschedule the same job after onStopJob paused attached handles. Reconcile
            // the persisted queue once at job start, not on every 1.5-second UI poll.
            // Preserve the crash guard so a native crash cannot create a restart loop.
            if (!engine.isStarted() && NativeTransferCrashGuard.shouldSkipAutomaticRestore(applicationContext) {
                    engine.markInterruptedTransfersForManualRetry()
                }) {
                android.util.Log.e("VividDownloads", "Skipped one automatic JobService native restore after an interrupted transfer start")
                activeJob = false
                jobFinished(params, false)
                stopWorker()
                return@post
            }

            NativeTransferCrashGuard.arm(applicationContext)
            try {
                engine.restore()
            } catch (error: Exception) {
                NativeTransferCrashGuard.clear(applicationContext)
                android.util.Log.e("VividDownloads", "JobService could not restore the native transfer queue", error)
                activeJob = false
                jobFinished(params, true)
                stopWorker()
                return@post
            }

            var estimatedBytesUpdated = false
            val monitor = object : Runnable {
                override fun run() {
                    val active = runCatching { engine.snapshots().filter { it.status in ACTIVE_STATES } }
                        .onFailure { android.util.Log.e("VividDownloads", "Transfer monitor could not read native torrent state; keeping the job alive", it) }
                        .getOrElse {
                            handler?.postDelayed(this, POLL_MS * 2)
                            return
                        }
                    if (Build.VERSION.SDK_INT >= 34 && !estimatedBytesUpdated) {
                        val estimate = active.sumOf { it.totalBytes }.coerceAtLeast(0L)
                        if (estimate > 0L) {
                            runCatching { updateEstimatedNetworkBytes(params, estimate, 0L) }
                                .onFailure { android.util.Log.w("VividDownloads", "Could not update the user-initiated job's payload estimate", it) }
                            estimatedBytesUpdated = true
                        }
                    }
                    if (active.isEmpty()) {
                        jobFinished(params, false)
                        activeJob = false
                        stopWorker()
                        return
                    }
                    val current = active.first()
                    if (Build.VERSION.SDK_INT >= 34) {
                        setNotification(params, NOTIFICATION_ID,
                            notification(if (active.size == 1) current.title + " · " + current.progress + "%" else active.size.toString() + " downloads in progress"),
                            JobService.JOB_END_NOTIFICATION_POLICY_REMOVE)
                    }
                    handler?.postDelayed(this, POLL_MS)
                }
            }
            monitor.run()
        }
        return true
    }

    override fun onDestroy() {
        activeJob = false
        stopWorker()
        super.onDestroy()
    }

    override fun onStopJob(params: JobParameters): Boolean {
        val userStopped = Build.VERSION.SDK_INT >= 34 &&
            params.stopReason == JobParameters.STOP_REASON_USER
        runCatching {
            val engine = NativeTorrentEngineProvider.get(applicationContext)
            if (userStopped) engine.pauseAll() else engine.pauseAllForSystemStop()
        }
        activeJob = false
        stopWorker()
        // A user-requested stop remains paused. System interruptions retain a
        // queued state so JobScheduler's retry can attach and resume the transfer.
        return !userStopped
    }

    private fun stopWorker() {
        handler?.removeCallbacksAndMessages(null)
        worker?.quitSafely()
        handler = null
        worker = null
        activeParams = null
    }

    private fun notification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Vivid Cinema downloads")
            .setContentText(text)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .build()

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Vivid downloads", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    companion object {
        @Volatile private var activeJob = false
        private const val JOB_ID = 7403
        private const val NOTIFICATION_ID = 7403
        private const val CHANNEL_ID = "vivid_native_transfer_uidt"
        private const val POLL_MS = 1_500L
        private val ACTIVE_STATES = setOf("queued", "preparing", "verifying", "downloading")

        @Synchronized
        fun schedule(context: Context, estimatedDownloadBytes: Long = JobInfo.NETWORK_BYTES_UNKNOWN.toLong()): Boolean {
            if (Build.VERSION.SDK_INT < 34) return false
            if (activeJob) return true
            return runCatching {
                val scheduler = context.getSystemService(JobScheduler::class.java)
                val job = JobInfo.Builder(JOB_ID, ComponentName(context, NativeTorrentTransferJobService::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setUserInitiated(true)
                    .setEstimatedNetworkBytes(
                        estimatedDownloadBytes.takeIf { it > 0L } ?: JobInfo.NETWORK_BYTES_UNKNOWN.toLong(),
                        0L
                    )
                    // Torrent pieces are resumable; a small chunk lets Android make
                    // forward progress without treating the entire movie as all-or-nothing.
                    .setMinimumNetworkChunkBytes(
                        estimatedDownloadBytes.takeIf { it > 0L }?.coerceAtMost(1024L * 1024L)
                            ?: 1024L * 1024L
                    )
                    .build()
                scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS
            }.getOrDefault(false)
        }
    }
}
