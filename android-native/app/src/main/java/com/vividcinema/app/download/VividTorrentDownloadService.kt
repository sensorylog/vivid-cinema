/*
 * Vivid Cinema torrent foreground service, adapted from Reikai's torrent runtime.
 * GPL-3.0; see android-native/THIRD_PARTY_LICENSES/GPL-3.0.txt.
 */
package com.vividcinema.app.download

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationManagerCompat

class VividTorrentDownloadService : Service() {
    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID, "Vivid torrent downloads", NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
        startForeground(NOTIFICATION_ID, notification("Preparing torrent downloads"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        VividTorrentDownloadEngine.resumePending(applicationContext)
        return START_STICKY
    }

    private fun notification(message: String): Notification =
        Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Vivid Cinema")
            .setContentText(message)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "vivid_torrent_downloads"
        private const val NOTIFICATION_ID = 6403
    }
}
