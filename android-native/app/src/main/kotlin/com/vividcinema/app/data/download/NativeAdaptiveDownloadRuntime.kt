package com.vividcinema.app.data.download

import android.app.Notification
import android.net.Uri
import com.vividcinema.app.R
import androidx.core.app.NotificationCompat
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.exoplayer.offline.DefaultDownloadIndex
import androidx.media3.exoplayer.offline.DefaultDownloaderFactory
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadRequest
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Scheduler
import java.io.File
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/** Persistent Media3 offline pipeline for provider-authorized VOD HLS/DASH. */
@UnstableApi
data class AdaptiveDownloadSnapshot(
    val id: String,
    val title: String,
    val profileId: String,
    val contentId: String,
    val releaseId: String,
    val mimeType: String,
    val uri: Uri,
    val state: Int,
    val percent: Int
)

@UnstableApi
object NativeAdaptiveDownloadRuntime {
    private const val USER_STOP_REASON = 1
    @Volatile private var manager: DownloadManager? = null
    @Volatile private var cache: SimpleCache? = null

    @Synchronized
    fun downloadManager(context: android.content.Context): DownloadManager {
        manager?.let { return it }
        val app = context.applicationContext
        val database = StandaloneDatabaseProvider(app)
        val directory = File(app.filesDir, "adaptive-offline-cache").apply { mkdirs() }
        val downloadCache = SimpleCache(directory, NoOpCacheEvictor(), database)
        val upstream = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(false)
            .setConnectTimeoutMs(20_000)
            .setReadTimeoutMs(30_000)
        val cacheFactory = CacheDataSource.Factory().setCache(downloadCache).setUpstreamDataSourceFactory(upstream)
        val executor = Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "vivid-adaptive-download").apply { isDaemon = true }
        }
        val created = DownloadManager(app, DefaultDownloadIndex(database),
            DefaultDownloaderFactory(cacheFactory, executor)).apply {
            maxParallelDownloads = 1
            minRetryCount = 4
        }
        cache = downloadCache
        manager = created
        return created
    }

    /**
     * The caller must supply a source returned by the Vivid/provider authorization flow.
     * A playable stream URL alone is never sufficient.
     */
    fun enqueueAuthorized(
        context: android.content.Context,
        contentId: String,
        profileId: String,
        releaseId: String,
        title: String,
        manifestUrl: String,
        mimeType: String,
        expectedBytes: Long,
        allowedHosts: Set<String>,
        authorizationReference: String,
        authorizationExpiresAtMs: Long
    ): String {
        require(contentId.isNotBlank() && title.isNotBlank())
        val cacheDirectory = File(context.applicationContext.filesDir, "adaptive-offline-cache").apply { mkdirs() }
        val requiredSpace = expectedBytes.coerceIn(0L, 10_000_000_000_000L) + 128L * 1024L * 1024L
        require(cacheDirectory.usableSpace >= requiredSpace) { "There is not enough free device storage for this offline download." }
        require(authorizationReference.isNotBlank()) { "Offline permission is missing." }
        require(authorizationExpiresAtMs > System.currentTimeMillis()) { "Offline permission has expired." }
        val url = URL(manifestUrl)
        require(url.protocol.equals("https", true) && url.host.lowercase() in allowedHosts.map { it.lowercase() }) {
            "The adaptive stream is outside the approved provider host list."
        }
        val normalizedMime = mimeType.lowercase()
        require(normalizedMime in setOf("application/x-mpegurl", "application/vnd.apple.mpegurl", "application/dash+xml")) {
            "Only HLS and DASH manifests are supported."
        }
        val identity = contentId + "|" + releaseId + "|" + manifestUrl
        val id = "vivid-adaptive-" + MessageDigest.getInstance("SHA-256")
            .digest(identity.toByteArray(Charsets.UTF_8))
            .take(16).joinToString("") { "%02x".format(it) }
        val request = DownloadRequest.Builder(id, Uri.parse(manifestUrl))
            .setMimeType(normalizedMime)
            .setData(("$contentId|$profileId|$releaseId|$title|$authorizationExpiresAtMs").toByteArray())
            .build()
        DownloadService.sendAddDownload(context, VividAdaptiveDownloadService::class.java, request, true)
        return id
    }

    fun snapshots(context: android.content.Context): List<AdaptiveDownloadSnapshot> {
        val index = downloadManager(context).downloadIndex
        val cursor = index.getDownloads(intArrayOf())
        return try {
            buildList {
                while (cursor.moveToNext()) {
                    val download = cursor.download
                    val parts = download.request.data.toString(Charsets.UTF_8).split("|")
                    add(AdaptiveDownloadSnapshot(
                        id = download.request.id,
                        title = parts.getOrNull(3).orEmpty().ifBlank { "Offline video" },
                        profileId = parts.getOrNull(1).orEmpty(),
                        contentId = parts.getOrNull(0).orEmpty(),
                        releaseId = parts.getOrNull(2).orEmpty().ifBlank { "default" },
                        mimeType = download.request.mimeType.orEmpty(),
                        uri = download.request.uri,
                        state = download.state,
                        percent = download.percentDownloaded.toInt().coerceIn(0, 100)
                    ))
                }
            }
        } finally {
            cursor.close()
        }
    }

    fun pause(context: android.content.Context, id: String) =
        DownloadService.sendSetStopReason(context, VividAdaptiveDownloadService::class.java, id, USER_STOP_REASON, true)

    fun resume(context: android.content.Context, id: String) {
        val existing = downloadManager(context).downloadIndex.getDownload(id)
        if (existing?.state == Download.STATE_FAILED) {
            DownloadService.sendRemoveDownload(context, VividAdaptiveDownloadService::class.java, id, true)
            DownloadService.sendAddDownload(context, VividAdaptiveDownloadService::class.java, existing.request, true)
        } else {
            DownloadService.sendSetStopReason(context, VividAdaptiveDownloadService::class.java, id, Download.STOP_REASON_NONE, true)
        }
    }

    fun remove(context: android.content.Context, id: String) =
        DownloadService.sendRemoveDownload(context, VividAdaptiveDownloadService::class.java, id, true)

    fun cacheForPlayback(context: android.content.Context): SimpleCache {
        downloadManager(context)
        return checkNotNull(cache)
    }
}

@UnstableApi
class VividAdaptiveDownloadService : DownloadService(
    4102,
    DEFAULT_FOREGROUND_NOTIFICATION_UPDATE_INTERVAL,
    "vivid_adaptive_downloads",
    R.string.download_channel_name,
    R.string.download_channel_description
) {
    override fun getDownloadManager(): DownloadManager = NativeAdaptiveDownloadRuntime.downloadManager(this)
    override fun getScheduler(): Scheduler? = null

    override fun onTimeout(startId: Int, fgsType: Int) {
        // Android 15+ data-sync FGS timeout: pause at a persisted segment boundary.
        runCatching { getDownloadManager().pauseDownloads() }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
    }

    override fun getForegroundNotification(downloads: MutableList<Download>, notMetRequirements: Int): Notification {
        val active = downloads.count { it.state == Download.STATE_DOWNLOADING }
        val text = when {
            notMetRequirements != 0 -> "Waiting for a network connection"
            active > 0 -> "Downloading " + active + " offline item(s)"
            else -> "Preparing offline downloads"
        }
        return NotificationCompat.Builder(this, "vivid_adaptive_downloads")
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Vivid Cinema")
            .setContentText(text)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .build()
    }
}
