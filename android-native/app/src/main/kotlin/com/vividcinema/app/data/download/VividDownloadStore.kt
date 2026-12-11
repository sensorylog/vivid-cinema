package com.vividcinema.app.data.download

import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.StreamKey
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheKeyFactory
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.dash.manifest.DashManifestParser
import androidx.media3.exoplayer.hls.playlist.HlsMultivariantPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParser
import androidx.media3.exoplayer.offline.DefaultDownloadIndex
import androidx.media3.exoplayer.offline.DefaultDownloaderFactory
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadRequest
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.offline.Downloader
import androidx.media3.exoplayer.offline.DownloaderFactory
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Vivid integration of Reikai's Media3 download engine.
 *
 * Keeps direct files and adaptive HLS/DASH media in a persistent, non-evicting
 * cache. Every request carries its Vivid authorization metadata and headers.
 */
object VividDownloadStore {
    data class Meta(
        val grant: OfflineDownloadGrant,
        val displayTitle: String
    )

    data class Item(val download: Download, val meta: Meta) {
        val id: String get() = download.request.id
        val url: String get() = download.request.uri.toString()
    }

    private val executor = Executors.newFixedThreadPool(4)
    private const val USER_AGENT = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36"
    private var database: StandaloneDatabaseProvider? = null
    private var offline: SimpleCache? = null
    private var manager: DownloadManager? = null

    @Synchronized
    private fun database(context: Context): StandaloneDatabaseProvider =
        database ?: StandaloneDatabaseProvider(context.applicationContext).also { database = it }

    @Synchronized
    fun cache(context: Context): SimpleCache = offline ?: SimpleCache(
        File(context.applicationContext.getExternalFilesDir(null) ?: context.applicationContext.filesDir, "vivid-offline"),
        NoOpCacheEvictor(),
        database(context)
    ).also { offline = it }

    private fun client(grant: OfflineDownloadGrant): OkHttpClient {
        val allowed = grant.allowedHosts.map { it.lowercase() }.toSet()
        return OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .followRedirects(true)
            .followSslRedirects(true)
            .addInterceptor { chain ->
                val request = chain.request()
                val withAgent = if (request.header("User-Agent").isNullOrBlank()) {
                    request.newBuilder().header("User-Agent", USER_AGENT).build()
                } else request
                chain.proceed(withAgent)
            }
            // Network interceptors run for redirect exchanges too, so a redirect
            // cannot escape the provider's server-issued hostname allowlist.
            .addNetworkInterceptor { chain ->
                val request = chain.request()
                if (!request.url.isHttps) throw IOException("Offline sources must use HTTPS.")
                if (request.url.host.lowercase() !in allowed) {
                    throw IOException("The download source redirected to an unapproved host.")
                }
                chain.proceed(request)
            }
            .build()
    }

    private fun http(meta: Meta): OkHttpDataSource.Factory =
        OkHttpDataSource.Factory(client(meta.grant)).setDefaultRequestProperties(meta.grant.headers)

    /** Called by Media3's service; downloads start paused until Vivid revalidates stored grants. */
    @Synchronized
    fun manager(context: Context): DownloadManager {
        manager?.let { return it }
        val app = context.applicationContext
        val factory = object : DownloaderFactory {
            override fun createDownloader(request: DownloadRequest): Downloader {
                val saved = meta(request) ?: throw IOException("The saved Vivid download metadata is invalid.")
                val upstream = http(saved)
                val source = CacheDataSource.Factory().setCache(cache(app))
                    .setCacheKeyFactory(profileCacheKeyFactory(saved.grant.profileId))
                    .setUpstreamDataSourceFactory(upstream)
                return DefaultDownloaderFactory(source, executor).createDownloader(request)
            }
        }
        return DownloadManager(app, DefaultDownloadIndex(database(app)), factory).apply {
            maxParallelDownloads = 2
            pauseDownloads()
        }.also { manager = it }
    }

    suspend fun enqueue(context: Context, grant: OfflineDownloadGrant, displayTitle: String, resume: Boolean = true): String {
        require(grant.isValidNow()) { "This offline permission has expired. Check the release again." }
        val uri = Uri.parse(grant.sourceUrl)
        require(uri.scheme.equals("https", true) && !uri.host.isNullOrBlank()) {
            "The approved download URL must use HTTPS."
        }
        require(uri.host!!.lowercase() in grant.allowedHosts.map { it.lowercase() }.toSet()) {
            "The download host is not approved for this release."
        }
        require(grant.sourceExpiresAtEpochMs <= 0L || grant.sourceExpiresAtEpochMs > System.currentTimeMillis()) {
            "This download link has expired. Check the release again."
        }
        val id = jobId(grant)
        val meta = Meta(grant, displayTitle.ifBlank { grant.title })
        val (detectedMime, keys) = withContext(Dispatchers.IO) { inspect(uri.toString(), meta) }
        val mime = detectedMime ?: grant.mimeType.takeIf { it.isNotBlank() }
        val request = DownloadRequest.Builder(id, uri)
            .setMimeType(mime)
            .setStreamKeys(keys)
            .setData(encode(meta))
            .build()
        val app = context.applicationContext
        ensureStorage(app, grant, uri)
        manager(app)
        DownloadService.sendAddDownload(app, VividDownloadService::class.java, request, false)
        if (resume) manager(app).resumeDownloads()
        return id
    }

    private fun jobId(grant: OfflineDownloadGrant): String =
        listOf(grant.contentId, grant.profileId, grant.releaseId).joinToString("|")

    private fun ensureStorage(context: Context, grant: OfflineDownloadGrant, uri: Uri) {
        if (grant.sizeBytes <= 0L) return
        val app = context.applicationContext
        val directory = app.getExternalFilesDir(null) ?: app.filesDir
        val existing = runCatching { manager(app).downloadIndex.getDownload(jobId(grant)) }.getOrNull()
        val alreadyDownloaded = if (existing?.request?.uri == uri) existing.bytesDownloaded.coerceAtLeast(0L) else 0L
        val remaining = (grant.sizeBytes - alreadyDownloaded).coerceAtLeast(0L)
        val safetyMargin = maxOf(64L * 1024L * 1024L, remaining / 20L)
        val available = directory.usableSpace
        if (available > 0L && available < remaining + safetyMargin) {
            throw IOException("There is not enough free storage for this download. Free up space and try again.")
        }
    }

    private fun get(url: String, meta: Meta, range: String? = null): Response {
        val request = Request.Builder().url(url).apply {
            meta.grant.headers.forEach { (key, value) -> header(key, value) }
            if (range != null) header("Range", range)
        }.build()
        val response = client(meta.grant).newCall(request).execute()
        if (!response.isSuccessful) {
            response.close()
            throw IOException("The download source returned HTTP ${response.code}.")
        }
        return response
    }

    /** Detects web pages and adaptive manifests before a job enters the queue. */
    private fun inspect(url: String, meta: Meta): Pair<String?, List<StreamKey>> {
        val (type, head) = get(url, meta, "bytes=0-2047").use {
            it.header("Content-Type").orEmpty().lowercase() to
                it.peekBody(2048).string().trimStart('\uFEFF', ' ', '\n', '\r')
        }
        return when {
            head.startsWith("#EXTM3U") || "mpegurl" in type ->
                MimeTypes.APPLICATION_M3U8 to hlsKeys(url, meta)
            "<MPD" in head || "dash+xml" in type ->
                MimeTypes.APPLICATION_MPD to dashKeys(url, meta)
            "text/html" in type || head.startsWith("<!doctype html", ignoreCase = true) ||
                head.startsWith("<html", ignoreCase = true) || "application/json" in type ||
                head.startsWith("{") ->
                throw IOException("This source returned a web page or API error, not a downloadable video.")
            else -> {
                val sourceType = meta.grant.sourceType.lowercase()
                require(sourceType == "https" || sourceType == "direct" || sourceType == "file") {
                    "The selected source does not match its approved HLS/DASH type."
                }
                null to emptyList()
            }
        }
    }

    /** Reikai's adaptive quality policy: best video rendition up to 1080p, or best available. */
    private fun hlsKeys(url: String, meta: Meta): List<StreamKey> = get(url, meta).use { response ->
        val playlist = HlsPlaylistParser().parse(Uri.parse(response.request.url.toString()), response.body?.byteStream() ?: throw IOException("The adaptive manifest response was empty."))
        if (playlist !is HlsMultivariantPlaylist || playlist.variants.isEmpty()) return@use emptyList()
        val all = playlist.variants.indices.toList()
        val pool = all.filter { playlist.variants[it].format.height <= 1080 }.ifEmpty { all }
        val best = pool.maxByOrNull {
            playlist.variants[it].format.height * 100_000_000L + playlist.variants[it].format.bitrate
        } ?: return@use emptyList()
        val audioGroup = playlist.variants[best].audioGroupId
        listOf(StreamKey(0, best)) + playlist.audios.indices
            .filter { audioGroup != null && playlist.audios[it].groupId == audioGroup }
            .map { StreamKey(1, it) }
    }

    private fun dashKeys(url: String, meta: Meta): List<StreamKey> = get(url, meta).use { response ->
        val manifest = DashManifestParser().parse(Uri.parse(response.request.url.toString()), response.body?.byteStream() ?: throw IOException("The adaptive manifest response was empty."))
        buildList {
            for (period in 0 until manifest.periodCount) {
                manifest.getPeriod(period).adaptationSets.forEachIndexed { adaptationIndex, set ->
                    val reps = set.representations
                    if (reps.isEmpty()) return@forEachIndexed
                    if (set.type != C.TRACK_TYPE_VIDEO && set.type != C.TRACK_TYPE_AUDIO) return@forEachIndexed
                    val pool = reps.indices.filter { reps[it].format.height <= 1080 }.ifEmpty { reps.indices.toList() }
                    val best = pool.maxByOrNull {
                        reps[it].format.height * 100_000_000L + reps[it].format.bitrate
                    } ?: return@forEachIndexed
                    add(StreamKey(period, adaptationIndex, best))
                }
            }
        }
    }

    suspend fun list(context: Context): List<Item> {
        val downloadManager = manager(context)
        val saved = withContext(Dispatchers.IO) {
            val result = ArrayList<Download>()
            downloadManager.downloadIndex.getDownloads().use { cursor ->
                while (cursor.moveToNext()) result.add(cursor.download)
            }
            result
        }
        val live = downloadManager.currentDownloads.associateBy { it.request.id }
        return saved.map { live[it.request.id] ?: it }
            .sortedByDescending { it.startTimeMs }
            .mapNotNull { download -> meta(download.request)?.let { Item(download, it) } }
    }

    fun pause(context: Context, id: String) {
        DownloadService.sendSetStopReason(
            context.applicationContext, VividDownloadService::class.java, id, 1, false
        )
    }

    fun remove(context: Context, id: String) {
        DownloadService.sendRemoveDownload(context.applicationContext, VividDownloadService::class.java, id, false)
    }

    fun resumeAll(context: Context) = manager(context).resumeDownloads()

    fun pauseAll(context: Context) = manager(context).pauseDownloads()

    suspend fun resume(context: Context, item: Item, grant: OfflineDownloadGrant, resumeNow: Boolean = true) {
        require(jobId(grant) == item.id) { "The renewed grant does not match this download." }
        enqueue(context, grant, item.meta.displayTitle, resume = resumeNow)
    }

    fun requestFor(context: Context, url: String, profileId: String): DownloadRequest? = runCatching {
        manager(context).downloadIndex.getDownloads(Download.STATE_COMPLETED).use { cursor ->
            while (cursor.moveToNext()) {
                val request = cursor.download.request
                if (request.uri.toString() == url && meta(request)?.grant?.profileId == profileId) {
                    return@use request
                }
            }
            null
        }
    }.getOrNull()

    private fun profileCacheKeyFactory(profileId: String) = CacheKeyFactory { dataSpec ->
        profileId + "|" + (dataSpec.key ?: dataSpec.uri.toString())
    }

    fun offlineMediaSourceFactory(context: Context, profileId: String): DefaultMediaSourceFactory {
        val cacheOnly = CacheDataSource.Factory()
            .setCache(cache(context))
            .setCacheKeyFactory(profileCacheKeyFactory(profileId))
            .setUpstreamDataSourceFactory(DataSource.Factory {
                throw IOException("This video is not fully available offline.")
            })
        return DefaultMediaSourceFactory(cacheOnly)
    }

    private fun encode(meta: Meta): ByteArray {
        val grant = meta.grant
        return JSONObject()
            .put("displayTitle", meta.displayTitle)
            .put("grant", JSONObject()
                .put("contentId", grant.contentId)
                .put("releaseId", grant.releaseId)
                .put("profileId", grant.profileId)
                .put("providerId", grant.providerId)
                .put("sourceType", grant.sourceType)
                .put("sourceUrl", grant.sourceUrl)
                .put("allowedHosts", JSONArray(grant.allowedHosts.toList()))
                .put("headers", JSONObject(grant.headers))
                .put("title", grant.title)
                .put("quality", grant.quality)
                .put("sizeBytes", grant.sizeBytes)
                .put("fileName", grant.fileName)
                .put("mimeType", grant.mimeType)
                .put("grant", grant.grant)
                .put("expiresAt", grant.expiresAtEpochMs)
                .put("sourceExpiresAt", grant.sourceExpiresAtEpochMs)
                .put("sha256", grant.expectedSha256 ?: JSONObject.NULL))
            .toString().toByteArray(Charsets.UTF_8)
    }

    private fun meta(request: DownloadRequest): Meta? = runCatching {
        val root = JSONObject(String(request.data, Charsets.UTF_8))
        val value = root.getJSONObject("grant")
        val hosts = value.optJSONArray("allowedHosts") ?: JSONArray()
        val headers = value.optJSONObject("headers") ?: JSONObject()
        val grant = OfflineDownloadGrant(
            contentId = value.getString("contentId"),
            releaseId = value.getString("releaseId"),
            profileId = value.getString("profileId"),
            providerId = value.getString("providerId"),
            sourceType = value.getString("sourceType"),
            sourceUrl = value.getString("sourceUrl"),
            allowedHosts = (0 until hosts.length()).mapNotNull { hosts.optString(it).takeIf(String::isNotBlank) }.toSet(),
            title = value.optString("title"),
            quality = value.optString("quality"),
            sizeBytes = value.optLong("sizeBytes"),
            fileName = value.optString("fileName"),
            mimeType = value.optString("mimeType"),
            grant = value.getString("grant"),
            expiresAtEpochMs = value.getLong("expiresAt"),
            sourceExpiresAtEpochMs = value.optLong("sourceExpiresAt"),
            expectedSha256 = value.optString("sha256").takeIf { it.isNotBlank() && it != "null" },
            headers = headers.keys().asSequence().associateWith { headers.getString(it) }
        )
        Meta(grant, root.optString("displayTitle", grant.title))
    }.getOrNull()
}
