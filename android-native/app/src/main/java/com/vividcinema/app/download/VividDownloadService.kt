/*
 * Adapted from Reikai (https://github.com/raman-codes-6368/Reikai), GPL-3.0.
 * Modified for Vivid Cinema on 12 December 2026.
 * See android-native/THIRD_PARTY_LICENSES/GPL-3.0.txt.
 */
package com.vividcinema.app.download

import android.app.Notification
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Scheduler
import com.vividcinema.app.R

/** Keeps queued media transfers alive in the foreground with a persistent progress notification. */
class VividDownloadService : DownloadService(
    SERVICE_ID,
    FOREGROUND_NOTIFICATION_UPDATE_INTERVAL,
    CHANNEL_ID,
    R.string.vivid_downloads_channel,
    0
) {
    override fun getDownloadManager(): DownloadManager = VividDownloadStore.manager(this)

    override fun getScheduler(): Scheduler? = null

    override fun getForegroundNotification(
        downloads: MutableList<Download>,
        notMetRequirements: Int
    ): Notification {
        val active = downloads.filter { it.state == Download.STATE_DOWNLOADING }
        val progress = active.map { it.percentDownloaded }.filter { it >= 0f }.average()
        val title = if (active.size == 1) {
            "Downloading " + (VividDownloadStore.decode(active.first().request.data)?.title ?: "media")
        } else {
            "Downloading " + active.size + " Vivid titles"
        }
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setProgress(100, if (progress.isNaN()) 0 else progress.toInt(), progress.isNaN())
            .setOngoing(active.isNotEmpty())
            .setOnlyAlertOnce(true)
            .build()
    }

    companion object {
        private const val SERVICE_ID = 6402
        private const val FOREGROUND_NOTIFICATION_UPDATE_INTERVAL = 1000L
        private const val CHANNEL_ID = "vivid_media_downloads"
    }
}
