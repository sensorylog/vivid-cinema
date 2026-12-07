package com.vividcinema.app.data.download

import android.app.Notification
import android.net.Uri
import com.vividcinema.app.R
import androidx.core.app.NotificationCompat
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.exoplayer.offline.DefaultDownloadIndex
import androidx.media3.exoplayer.offline.DefaultDownloaderFactory
import androidx.media3.exoplayer.offline.Downloader
import androidx.media3.exoplayer.offline.DownloaderFactory
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadRequest
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.Scheduler
import java.io.File
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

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
    @Volatile private var downloadExecutor: ExecutorService? = null

    @Synchronized
    fun downloadManager(context: android.content.Context): DownloadManager {
        manager?.let { return it }
        val app = context.applicationContext
        val database = StandaloneDatabaseProvider(app)
        val directory = File(app.filesDir, "adaptive-offline-cache").apply { mkdirs() }
        val downloadCache = SimpleCache(directory, NoOpCacheEvictor(), database)
        val executor = Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "vivid-adaptive-download").apply { isDaemon = true }
        }
        val downloaderFactory = object : DownloaderFactory {
            override fun createDownloader(request: DownloadRequest): Downloader {
                val metadata = JSONObject(request.data.toString(Charsets.UTF_8))
                val profileId = metadata.optString("profileId")
                require(profileId.isNotBlank()) { "The saved adaptive download has no profile owner." }
                val hostArray = metadata.optJSONArray("allowedHosts") ?: JSONArray()
                val hosts = buildSet {
                    for (index in 0 until hostArray.length()) {
                        hostArray.optString(index).lowercase().takeIf { it.isNotBlank() }?.let(::add)
                    }
                }
                require(hosts.isNotEmpty()) { "The saved adaptive download has no approved host list." }
                val client = OkHttpClient.Builder()
                    .followRedirects(false)
                    .followSslRedirects(false)
                    .addInterceptor { chain ->
                        var current = chain.request()
                        for (attempt in 0..5) {
                            val response = chain.proceed(current)
                            if (response.code !in 300..399) return@addInterceptor response
                            val location = response.header("Location") ?: return@addInterceptor response
                            val target = current.url.resolve(location)
                                ?: run { response.close(); throw IOException("Invalid adaptive redirect.") }
                            if (target.scheme != "https" || target.host.lowercase() !in hosts || target.encodedQuery != null || target.encodedFragment != null) {
                                response.close()
                                throw IOException("Adaptive redirect is outside the provider's approved hosts.")
                            }
                            response.close()
                            current = current.newBuilder().url(target).build()
                        }
                        throw IOException("Too many adaptive redirects.")
                    }
                    .build()
                val http = OkHttpDataSource.Factory(client)
                val allowlisted = ResolvingDataSource.Factory(http) { spec: DataSpec ->
                    val host = spec.uri.host?.lowercase()
                    if (spec.uri.scheme != "https" || host !in hosts || spec.uri.query != null || spec.uri.fragment != null) {
                        throw IOException("Adaptive segment is outside the provider's approved HTTPS hosts.")
                    }
                    spec
                }
                val cacheFactory = CacheDataSource.Factory()
                    .setCache(downloadCache)
                    .setUpstreamDataSourceFactory(allowlisted)
                    // Media3 cache keys are scoped to both profile and download. Removing
                    // one profile's copy must never evict another profile's identical URL.
                    .setCacheKeyFactory { spec ->
                        adaptiveCacheKey(profileId, request.id, spec.key ?: spec.uri.toString())
                    }
                return DefaultDownloaderFactory(cacheFactory, executor).createDownloader(request)
            }
        }
        val created = DownloadManager(app, DefaultDownloadIndex(database), downloaderFactory).apply {
            maxParallelDownloads = 1
            minRetryCount = 4
        }
        cache = downloadCache
        downloadExecutor = executor
        manager = created
        return created
    }

    /**
     * The caller must supply a source returned by the Vivid/provider authorization flow.
     * A playable stream URL alone is never sufficient.
     */
    internal fun enqueueAuthorized(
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
        require(contentId.isNotBlank() && profileId.isNotBlank() && releaseId.isNotBlank() && title.isNotBlank())
        val cacheDirectory = File(context.applicationContext.filesDir, "adaptive-offline-cache").apply { mkdirs() }
        val requiredSpace = expectedBytes.coerceIn(0L, 10_000_000_000_000L) + 128L * 1024L * 1024L
        require(cacheDirectory.usableSpace >= requiredSpace) { "There is not enough free device storage for this offline download." }
        require(authorizationReference.isNotBlank()) { "Offline permission is missing." }
        require(authorizationExpiresAtMs > System.currentTimeMillis()) { "Offline permission has expired." }
        val url = URL(manifestUrl)
        require(url.protocol.equals("https", true) && url.query == null && url.ref == null &&
            url.host.lowercase() in allowedHosts.map { it.lowercase() }) {
            "The adaptive stream is outside the approved provider host list."
        }
        val normalizedMime = mimeType.lowercase()
        require(normalizedMime in setOf("application/x-mpegurl", "application/vnd.apple.mpegurl", "application/dash+xml")) {
            "Only HLS and DASH manifests are supported."
        }
        val id = adaptiveDownloadId(profileId, contentId, releaseId, manifestUrl)
        val metadata = JSONObject()
            .put("contentId", contentId)
            .put("profileId", profileId)
            .put("releaseId", releaseId)
            .put("title", title)
            .put("authorizationExpiresAt", authorizationExpiresAtMs)
            .put("allowedHosts", JSONArray(allowedHosts.map { it.lowercase() }))
        val request = DownloadRequest.Builder(id, Uri.parse(manifestUrl))
            .setMimeType(normalizedMime)
            .setData(metadata.toString().toByteArray())
            .build()
        DownloadService.sendAddDownload(context, VividAdaptiveDownloadService::class.java, request, true)
        return id
    }

    fun snapshots(context: android.content.Context): List<AdaptiveDownloadSnapshot> {
        val index = downloadManager(context).downloadIndex
        val cursor = index.getDownloads()
        return try {
            buildList {
                while (cursor.moveToNext()) {
                    val download = cursor.download
                    val metadata = runCatching { JSONObject(download.request.data.toString(Charsets.UTF_8)) }.getOrElse { JSONObject() }
                    add(AdaptiveDownloadSnapshot(
                        id = download.request.id,
                        title = metadata.optString("title", "Offline video").ifBlank { "Offline video" },
                        profileId = metadata.optString("profileId"),
                        contentId = metadata.optString("contentId"),
                        releaseId = metadata.optString("releaseId", "default"),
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

    fun allowedHosts(context: android.content.Context, id: String): Set<String> {
        val request = downloadManager(context).downloadIndex.getDownload(id)?.request
            ?: return emptySet()
        val metadata = runCatching { JSONObject(request.data.toString(Charsets.UTF_8)) }
            .getOrElse { JSONObject() }
        val values = metadata.optJSONArray("allowedHosts") ?: return emptySet()
        return buildSet {
            for (index in 0 until values.length()) {
                values.optString(index).lowercase().takeIf { it.isNotBlank() }?.let(::add)
            }
        }
    }

    internal fun pause(context: android.content.Context, id: String) =
        DownloadService.sendSetStopReason(context, VividAdaptiveDownloadService::class.java, id, USER_STOP_REASON, true)

    internal fun resume(context: android.content.Context, id: String) {
        val existing = downloadManager(context).downloadIndex.getDownload(id)
        if (existing?.state == Download.STATE_FAILED) {
            DownloadService.sendRemoveDownload(context, VividAdaptiveDownloadService::class.java, id, true)
            DownloadService.sendAddDownload(context, VividAdaptiveDownloadService::class.java, existing.request, true)
        } else {
            DownloadService.sendSetStopReason(context, VividAdaptiveDownloadService::class.java, id, Download.STOP_REASON_NONE, true)
        }
    }

    internal fun remove(context: android.content.Context, id: String) =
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


internal fun adaptiveDownloadId(profileId: String, contentId: String, releaseId: String, manifestUrl: String): String {
    require(profileId.isNotBlank() && contentId.isNotBlank() && releaseId.isNotBlank() && manifestUrl.isNotBlank())
    val identity = "$profileId|$contentId|$releaseId|$manifestUrl"
    return "vivid-adaptive-" + MessageDigest.getInstance("SHA-256")
        .digest(identity.toByteArray(Charsets.UTF_8))
        .take(16).joinToString("") { "%02x".format(it) }
}

internal fun adaptiveCacheKey(profileId: String, downloadId: String, sourceKey: String): String {
    require(profileId.isNotBlank() && downloadId.isNotBlank() && sourceKey.isNotBlank())
    return "$profileId|$downloadId|$sourceKey"
}
