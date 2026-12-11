package com.vividcinema.app.data.download

import android.app.Notification
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Scheduler
import com.vividcinema.app.R

/** Media3 foreground service, ported from Reikai and wired to Vivid's persistent queue. */
class VividDownloadService : DownloadService(
    41,
    1_000L,
    "vivid_downloads",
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
        val percent = active.map { it.percentDownloaded }.filter { it >= 0 }.average()
        return Notification.Builder(this, "vivid_downloads")
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(if (active.size > 1) "Downloading ${active.size} videos" else "Downloading")
            .setProgress(100, if (percent.isNaN()) 0 else percent.toInt(), percent.isNaN())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }
}
