/*
 * Vivid Cinema Android download engine.
 * Adapted from Reikai (https://github.com/raman-codes-6368/Reikai), Copyright (C) Reikai contributors.
 * Modified for Vivid Cinema on 12 December 2026.
 * Distributed under GNU GPL v3.0; see android-native/THIRD_PARTY_LICENSES/GPL-3.0.txt.
 */
package com.vividcinema.app.download

import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.StreamKey
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.DataSource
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
import com.vividcinema.app.domain.model.MediaTitle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Reikai DownloadStore port: persistent Media3 jobs for direct HTTP media, HLS and DASH.
 * Jobs and media cache survive process death. Torrent transport is handled by a separate engine adapter.
 */
object VividDownloadStore {
    data class Metadata(
        val titleId: Int,
        val mediaType: String,
        val title: String,
        val year: String,
        val posterUrl: String?,
        val quality: String,
        val sourceName: String,
        val episodeLabel: String,
        val headers: Map<String, String>
    )

    data class Item(val download: Download, val metadata: Metadata) {
        val id: String get() = download.request.id
        val url: String get() = download.request.uri.toString()
        val percent: Float get() = download.percentDownloaded.coerceIn(0f, 100f)
        val bytesDownloaded: Long get() = download.bytesDownloaded
        val totalBytes: Long get() = download.contentLength
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .followRedirects(true)
            .followSslRedirects(true)
            .connectionPool(ConnectionPool(10, 5, TimeUnit.MINUTES))
            .protocols(listOf(Protocol.HTTP_2, Protocol.HTTP_1_1))
            .dispatcher(Dispatcher().apply { maxRequests = 64; maxRequestsPerHost = 16 })
            .build()
    }

    @Volatile private var databaseProvider: StandaloneDatabaseProvider? = null
    @Volatile private var mediaCache: SimpleCache? = null
    @Volatile private var downloadManager: DownloadManager? = null

    @Synchronized
    private fun database(context: Context): StandaloneDatabaseProvider =
        databaseProvider ?: StandaloneDatabaseProvider(context.applicationContext).also { databaseProvider = it }

    @Synchronized
    fun cache(context: Context): SimpleCache {
        val app = context.applicationContext
        return mediaCache ?: SimpleCache(
            File(app.getExternalFilesDir(null) ?: app.filesDir, "vivid-offline-media"),
            NoOpCacheEvictor(),
            database(app)
        ).also { mediaCache = it }
    }

    private fun dataSource(headers: Map<String, String>) =
        OkHttpDataSource.Factory(httpClient)
            .setUserAgent(headers.entries.firstOrNull { it.key.equals("User-Agent", true) }?.value ?: DEFAULT_USER_AGENT)
            .setDefaultRequestProperties(headers)

    @Synchronized
    fun manager(context: Context): DownloadManager {
        downloadManager?.let { return it }
        val app = context.applicationContext
        val executor = Executors.newFixedThreadPool(4)
        val factory = object : DownloaderFactory {
            override fun createDownloader(request: DownloadRequest): Downloader {
                val headers = decode(request.data)?.headers.orEmpty()
                val cached = CacheDataSource.Factory()
                    .setCache(cache(app))
                    .setUpstreamDataSourceFactory(dataSource(headers))
                return DefaultDownloaderFactory(cached, executor).createDownloader(request)
            }
        }
        return DownloadManager(app, DefaultDownloadIndex(database(app)), factory)
            .apply { maxParallelDownloads = 2 }
            .also { downloadManager = it }
    }

    /**
     * Inspect the selected source before acknowledging it to the website.
     * The caller runs on JavaBridge; network inspection is moved to IO and
     * DownloadManager/service interaction is marshalled to the main thread.
     */
    suspend fun enqueue(
        context: Context,
        title: MediaTitle,
        url: String,
        quality: String,
        sourceName: String,
        episodeLabel: String = "",
        headers: Map<String, String> = emptyMap()
    ): String {
        val uri = Uri.parse(url)
        val host = uri.host?.lowercase()
        require((uri.scheme.equals("https", true) || uri.scheme.equals("http", true)) &&
            !host.isNullOrBlank() &&
            host !in setOf("localhost", "127.0.0.1", "::1", "0.0.0.0")
        ) { "The selected source is not a valid public HTTP media link." }
        val storageRoot = File(context.getExternalFilesDir(null) ?: context.filesDir, "vivid-offline-media")
        if (!storageRoot.exists() && !storageRoot.mkdirs()) {
            throw IOException("Vivid couldn't prepare storage for this download.")
        }
        if (storageRoot.usableSpace < MIN_FREE_SPACE_BYTES) {
            throw IOException("Your device is low on storage. Free up at least 128 MB, then try again.")
        }

        val safeHeaders = headers.filter { (key, value) ->
            key.isNotBlank() && value.isNotBlank() &&
                !key.equals("Host", true) &&
                !key.equals("Content-Length", true) &&
                !key.equals("Connection", true) &&
                !key.equals("Transfer-Encoding", true)
        }
        val metadata = Metadata(
            title.id, title.mediaType, title.title, title.year, title.posterUrl,
            quality.ifBlank { "Auto" }, sourceName, episodeLabel, safeHeaders
        )
        val idInput = listOf(
            title.mediaType, title.id.toString(), episodeLabel,
            metadata.quality, uri.toString()
        ).joinToString("\u0000")
        val id = "vivid-" + MessageDigest.getInstance("SHA-256")
            .digest(idInput.toByteArray(Charsets.UTF_8))
            .take(16).joinToString("") { "%02x".format(it) }

        // Do not report success for a dead URL, HTML landing page, or malformed
        // manifest. This is the same inspection flow used by Reikai's store.
        val (mime, streamKeys) = withContext(Dispatchers.IO) {
            inspect(uri.toString(), safeHeaders, metadata.quality)
        }
        val request = DownloadRequest.Builder(id, uri)
            .setMimeType(mime)
            .setStreamKeys(streamKeys)
            .setData(encode(metadata))
            .build()

        withContext(Dispatchers.Main.immediate) {
            manager(context.applicationContext)
            DownloadService.sendAddDownload(
                context.applicationContext, VividDownloadService::class.java, request, false
            )
        }
        return id
    }

    private fun execute(url: String, headers: Map<String, String>, range: String? = null): Response {
        val request = Request.Builder().url(url).apply {
            if (headers.keys.none { it.equals("User-Agent", true) }) header("User-Agent", DEFAULT_USER_AGENT)
            headers.forEach { (key, value) -> header(key, value) }
            if (range != null) header("Range", range)
        }.build()
        val response = httpClient.newCall(request).execute()
        if (!response.isSuccessful) {
            val code = response.code
            response.close()
            throw IOException("Source returned HTTP " + code)
        }
        return response
    }

    private fun inspect(url: String, headers: Map<String, String>, quality: String): Pair<String?, List<StreamKey>> {
        val (contentType, prefix) = execute(url, headers, "bytes=0-2047").use { response ->
            response.header("Content-Type").orEmpty().lowercase() to
                response.peekBody(2048).string().trimStart('\uFEFF', ' ', '\n', '\r')
        }
        return when {
            prefix.startsWith("#EXTM3U") || "mpegurl" in contentType ->
                MimeTypes.APPLICATION_M3U8 to hlsKeys(url, headers, quality)
            prefix.contains("<MPD", ignoreCase = true) || "dash+xml" in contentType ->
                MimeTypes.APPLICATION_MPD to dashKeys(url, headers, quality)
            "text/html" in contentType || prefix.startsWith("<!doctype html", true) ||
                prefix.startsWith("<html", true) ->
                throw IOException("This result is a webpage, not a downloadable media stream.")
            "application/json" in contentType || "text/json" in contentType ||
                "application/xml" in contentType || "text/xml" in contentType ||
                prefix.startsWith("{") || prefix.startsWith("[") ->
                throw IOException("This result is an API response, not a downloadable media stream.")
            contentType.startsWith("text/") ->
                throw IOException("This result is text, not a downloadable media stream.")
            else -> null to emptyList()
        }
    }

    private fun qualityLimit(quality: String): Int = when (quality.lowercase().replace(" ", "")) {
        "4k", "2160p", "uhd" -> 2160
        "1440p" -> 1440
        "1080p" -> 1080
        "720p" -> 720
        "480p" -> 480
        "360p" -> 360
        else -> Int.MAX_VALUE
    }

    private fun hlsKeys(url: String, headers: Map<String, String>, quality: String): List<StreamKey> =
        execute(url, headers).use { response ->
            val playlist = HlsPlaylistParser().parse(
                Uri.parse(response.request.url.toString()), response.body.byteStream()
            )
            if (playlist !is HlsMultivariantPlaylist || playlist.variants.isEmpty()) return@use emptyList()
            val variants = playlist.variants.indices
            val limit = qualityLimit(quality)
            val capped = variants.filter { playlist.variants[it].format.height <= limit }.ifEmpty { variants.toList() }
            val selected = capped.maxByOrNull {
                playlist.variants[it].format.height * 100_000_000L + playlist.variants[it].format.bitrate
            } ?: return@use emptyList()
            val audioGroup = playlist.variants[selected].audioGroupId
            listOf(StreamKey(0, selected)) + playlist.audios.indices
                .filter { audioGroup != null && playlist.audios[it].groupId == audioGroup }
                .map { StreamKey(1, it) }
        }

    private fun dashKeys(url: String, headers: Map<String, String>, quality: String): List<StreamKey> =
        execute(url, headers).use { response ->
            val manifest = DashManifestParser().parse(
                Uri.parse(response.request.url.toString()), response.body.byteStream()
            )
            buildList {
                for (period in 0 until manifest.periodCount) {
                    manifest.getPeriod(period).adaptationSets.forEachIndexed { adaptation, set ->
                        val reps = set.representations
                        if (reps.isEmpty()) return@forEachIndexed
                        if (set.type == C.TRACK_TYPE_VIDEO || set.type == C.TRACK_TYPE_AUDIO) {
                            val limit = qualityLimit(quality)
                            val candidates = reps.indices.filter { reps[it].format.height <= limit }
                                .ifEmpty { reps.indices.toList() }
                            val best = candidates.maxByOrNull {
                                reps[it].format.height * 100_000_000L + reps[it].format.bitrate
                            } ?: return@forEachIndexed
                            add(StreamKey(period, adaptation, best))
                        }
                    }
                }
            }
        }

    private fun encode(metadata: Metadata): ByteArray = JSONObject()
        .put("titleId", metadata.titleId)
        .put("mediaType", metadata.mediaType)
        .put("title", metadata.title)
        .put("year", metadata.year)
        .put("posterUrl", metadata.posterUrl)
        .put("quality", metadata.quality)
        .put("sourceName", metadata.sourceName)
        .put("episodeLabel", metadata.episodeLabel)
        .put("headers", JSONObject().also { json ->
            metadata.headers.forEach { (key, value) -> json.put(key, value) }
        })
        .toString().toByteArray(Charsets.UTF_8)

    fun decode(data: ByteArray): Metadata? = runCatching {
        val json = JSONObject(String(data, Charsets.UTF_8))
        val headers = json.optJSONObject("headers") ?: JSONObject()
        Metadata(
            json.getInt("titleId"), json.getString("mediaType"), json.getString("title"),
            json.optString("year"), json.optString("posterUrl").takeIf { it.isNotBlank() && it != "null" },
            json.optString("quality", "Auto"), json.optString("sourceName"),
            json.optString("episodeLabel"),
            headers.keys().asSequence().associateWith { headers.getString(it) }
        )
    }.getOrNull()

    suspend fun list(context: Context): List<Item> {
        // Match Reikai's thread contract: DownloadManager is created and its
        // live in-memory state is read on the main looper; the persistent
        // DownloadIndex cursor is read on IO.
        val downloadManager = withContext(Dispatchers.Main.immediate) {
            manager(context.applicationContext)
        }
        val stored = withContext(Dispatchers.IO) {
            runCatching {
                buildList {
                    downloadManager.downloadIndex.getDownloads().use { cursor ->
                        while (cursor.moveToNext()) cursor.download?.let(::add)
                    }
                }
            }.getOrDefault(emptyList())
        }
        val live = withContext(Dispatchers.Main.immediate) {
            downloadManager.currentDownloads.associateBy { it.request.id }
        }
        return stored.map { live[it.request.id] ?: it }
            .sortedByDescending { it.startTimeMs }
            .mapNotNull { download -> decode(download.request.data)?.let { Item(download, it) } }
    }

    fun pause(context: Context, id: String) {
        DownloadService.sendSetStopReason(
            context.applicationContext, VividDownloadService::class.java, id, STOP_REASON_USER, false
        )
    }

    fun resume(context: Context, item: Item) {
        if (item.download.state == Download.STATE_FAILED) {
            DownloadService.sendAddDownload(
                context.applicationContext, VividDownloadService::class.java, item.download.request, false
            )
        } else {
            DownloadService.sendSetStopReason(
                context.applicationContext, VividDownloadService::class.java,
                item.id, Download.STOP_REASON_NONE, false
            )
        }
    }

    fun request(context: Context, id: String): DownloadRequest? =
        runCatching { manager(context).downloadIndex.getDownload(id)?.request }.getOrNull()

    fun playbackDataSourceFactory(context: Context, request: DownloadRequest): DataSource.Factory {
        val headers = decode(request.data)?.headers.orEmpty()
        return CacheDataSource.Factory()
            .setCache(cache(context))
            .setUpstreamDataSourceFactory(dataSource(headers))
    }

    fun resumeById(context: Context, id: String) {
        val item = runCatching { manager(context).downloadIndex.getDownload(id) }.getOrNull() ?: return
        if (item.state == Download.STATE_FAILED) {
            DownloadService.sendAddDownload(context.applicationContext, VividDownloadService::class.java, item.request, false)
        } else {
            DownloadService.sendSetStopReason(context.applicationContext, VividDownloadService::class.java, id, Download.STOP_REASON_NONE, false)
        }
    }

    fun remove(context: Context, id: String) {
        DownloadService.sendRemoveDownload(
            context.applicationContext, VividDownloadService::class.java, id, false
        )
    }

    fun resumePending(context: Context) {
        runCatching {
            DownloadService.start(context.applicationContext, VividDownloadService::class.java)
        }.onFailure { android.util.Log.w("VividDownloads", "Pending download service did not start", it) }
    }

    private const val STOP_REASON_USER = 1
    private const val MIN_FREE_SPACE_BYTES = 128L * 1024L * 1024L
    private const val DEFAULT_USER_AGENT =
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/125.0 Mobile Safari/537.36"
}
