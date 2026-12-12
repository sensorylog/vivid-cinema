/*
 * Vivid Cinema persistent torrent download engine.
 * Adapted from Reikai TorrentStreamer and TorrentFileSelection, GPL-3.0.
 * Modified for persistent, completed offline files on 12 December 2026.
 * See android-native/THIRD_PARTY_LICENSES/GPL-3.0.txt.
 */
package com.vividcinema.app.download

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import java.io.File

/** Persistent libtorrent4j transfers. One torrent is activated at a time, as in Reikai's streamer. */
object VividTorrentDownloadEngine {
    data class Job(
        val id: String,
        val magnet: String,
        val fileIndex: Int?,
        val title: String,
        val titleId: Int,
        val mediaType: String,
        val year: String,
        val posterUrl: String?,
        val quality: String,
        val sourceName: String,
        val episodeLabel: String,
        val directory: String,
        val status: String,
        val progress: Double,
        val peers: Int,
        val speedBps: Long,
        val filePath: String?,
        val error: String?
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val queueMutex = Mutex()
    @Volatile private var session: SessionManager? = null
    private val handles = mutableMapOf<String, TorrentHandle>()
    @Volatile private var appContext: Context? = null

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences("vivid_torrent_downloads", Context.MODE_PRIVATE)

    private fun readAll(context: Context): MutableList<Job> {
        val raw = prefs(context).getString("jobs", "[]") ?: "[]"
        return runCatching {
            val array = JSONArray(raw)
            MutableList(array.length()) { index -> fromJson(array.getJSONObject(index)) }
        }.getOrDefault(mutableListOf())
    }

    private fun saveAll(context: Context, jobs: List<Job>) {
        val array = JSONArray()
        jobs.forEach { job -> array.put(toJson(job)) }
        prefs(context).edit().putString("jobs", array.toString()).apply()
    }

    private fun toJson(job: Job) = JSONObject()
        .put("id", job.id).put("magnet", job.magnet).put("fileIndex", job.fileIndex ?: -1)
        .put("title", job.title).put("titleId", job.titleId).put("mediaType", job.mediaType)
        .put("year", job.year).put("posterUrl", job.posterUrl).put("quality", job.quality)
        .put("sourceName", job.sourceName).put("episodeLabel", job.episodeLabel)
        .put("directory", job.directory).put("status", job.status).put("progress", job.progress)
        .put("peers", job.peers).put("speedBps", job.speedBps).put("filePath", job.filePath)
        .put("error", job.error)

    private fun fromJson(json: JSONObject) = Job(
        json.getString("id"), json.getString("magnet"), json.optInt("fileIndex", -1).takeIf { it >= 0 },
        json.getString("title"), json.optInt("titleId"), json.optString("mediaType", "movie"),
        json.optString("year"), json.optString("posterUrl").takeIf { it.isNotBlank() && it != "null" },
        json.optString("quality", "Unspecified"), json.optString("sourceName"),
        json.optString("episodeLabel"), json.getString("directory"),
        json.optString("status", "queued"), json.optDouble("progress", 0.0),
        json.optInt("peers"), json.optLong("speedBps"),
        json.optString("filePath").takeIf { it.isNotBlank() && it != "null" },
        json.optString("error").takeIf { it.isNotBlank() && it != "null" }
    )

    private fun update(context: Context, id: String, transform: (Job) -> Job) {
        synchronized(this) {
            val jobs = readAll(context)
            val index = jobs.indexOfFirst { it.id == id }
            if (index >= 0) {
                jobs[index] = transform(jobs[index])
                saveAll(context, jobs)
            }
        }
    }

    @Synchronized
    private fun session(context: Context): SessionManager {
        appContext = context.applicationContext
        return session ?: SessionManager().also {
            it.start()
            session = it
        }
    }

    fun enqueue(
        context: Context,
        magnet: String,
        fileIndex: Int?,
        title: String,
        titleId: Int,
        mediaType: String,
        year: String,
        posterUrl: String?,
        quality: String,
        sourceName: String,
        episodeLabel: String,
        webSeeds: List<String> = emptyList()
    ): String {
        require(magnet.startsWith("magnet:?", true)) { "This release does not contain a valid magnet link." }
        val id = "vivid-torrent-" + (mediaType + titleId + episodeLabel + quality + magnet.hashCode()).hashCode().toUInt().toString(16)
        val directory = File(context.filesDir, "vivid-torrents/" + id)
        val job = Job(
            id, addTrackers(magnet, webSeeds), fileIndex, title, titleId, mediaType, year, posterUrl,
            quality, sourceName, episodeLabel, directory.absolutePath, "queued", 0.0, 0, 0L, null, null
        )
        synchronized(this) {
            val jobs = readAll(context)
            if (jobs.none { it.id == id }) jobs.add(job)
            saveAll(context, jobs)
        }
        ContextCompat.startForegroundService(
            context.applicationContext,
            Intent(context.applicationContext, VividTorrentDownloadService::class.java)
        )
        scope.launch { startQueued(context.applicationContext) }
        return id
    }

    private fun addTrackers(magnet: String, webSeeds: List<String>): String {
        var value = magnet
        val trackers = listOf(
            "udp://tracker.opentrackr.org:1337/announce",
            "udp://open.stealth.si:80/announce",
            "udp://tracker.torrent.eu.org:451/announce"
        )
        webSeeds.take(8).forEach { seed ->
            runCatching {
                val parsed = java.net.URI(seed)
                val host = parsed.host?.lowercase().orEmpty()
                val privateHost = host == "localhost" || host.endsWith(".local") ||
                    host.startsWith("127.") || host.startsWith("10.") ||
                    host.startsWith("192.168.") || host.startsWith("169.254.") ||
                    Regex("^172\\.(1[6-9]|2[0-9]|3[01])\\.").containsMatchIn(host)
                if (parsed.scheme == "https" && host.isNotBlank() && !privateHost) {
                    value += "&ws=" + java.net.URLEncoder.encode(seed, "UTF-8")
                }
            }
        }
        trackers.forEach { tracker ->
            if (!value.contains(java.net.URLEncoder.encode(tracker, "UTF-8"), true)) {
                value += "&tr=" + java.net.URLEncoder.encode(tracker, "UTF-8")
            }
        }
        return value
    }

    fun resumePending(context: Context) {
        val jobs = readAll(context)
        if (jobs.any { it.status == "queued" || it.status == "downloading" || it.status == "finding" }) {
            ContextCompat.startForegroundService(
                context.applicationContext,
                Intent(context.applicationContext, VividTorrentDownloadService::class.java)
            )
            runPending(context)
        }
    }

    fun runPending(context: Context) {
        scope.launch { startQueued(context.applicationContext) }
    }

    private suspend fun startQueued(context: Context) = queueMutex.withLock {
        while (true) {
            val job = readAll(context).firstOrNull {
                it.status == "queued" || it.status == "downloading" || it.status == "finding"
            } ?: break
            runOne(context, job)
        }
        context.stopService(Intent(context, VividTorrentDownloadService::class.java))
    }

    private suspend fun runOne(context: Context, original: Job) {
        val directory = File(original.directory).apply { mkdirs() }
        update(context, original.id) { it.copy(status = "finding", error = null) }
        try {
            val manager = session(context)
            val metadata = manager.fetchMagnet(original.magnet, 45, directory)
                ?: throw IllegalStateException("No peers answered for this torrent.")
            val info = TorrentInfo(metadata)
            manager.download(info, directory)
            var handle: TorrentHandle? = null
            val until = System.currentTimeMillis() + 20_000
            while ((handle == null || !handle.isValid) && System.currentTimeMillis() < until) {
                handle = manager.find(info.infoHash())
                if (handle == null || !handle.isValid) delay(250)
            }
            val torrent = handle?.takeIf { it.isValid } ?: throw IllegalStateException("Torrent did not start.")
            synchronized(handles) { handles[original.id] = torrent }
            torrent.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD)
            val files = info.files()
            val selected = VividTorrentFileSelection.select(
                files.numFiles(), original.fileIndex,
                { files.fileSize(it) }, { files.fileName(it) }
            )
            for (index in 0 until files.numFiles()) {
                torrent.filePriority(index, if (index == selected) Priority.DEFAULT else Priority.IGNORE)
            }
            torrent.resume()
            val relativePath = files.filePath(selected)
            val root = directory.canonicalFile
            val output = File(directory, relativePath).canonicalFile
            require(output.path.startsWith(root.path + File.separator)) {
                "The torrent contains an unsafe file path."
            }
            val fileSize = files.fileSize(selected)
            require(fileSize > 0L) { "The selected torrent file is empty." }
            output.parentFile?.mkdirs()
            update(context, original.id) {
                it.copy(status = "downloading", filePath = output.absolutePath, error = null)
            }

            // Prioritise the beginning and container index at the tail, matching Reikai's startup strategy.
            val pieceLength = info.pieceLength().toLong()
            val fileOffset = files.fileOffset(selected)
            val firstPiece = (fileOffset / pieceLength).toInt()
            val lastPiece = ((fileOffset + fileSize - 1) / pieceLength).toInt()
            val headCount = minOf(8, lastPiece - firstPiece + 1)
            for (piece in firstPiece until firstPiece + headCount) {
                torrent.piecePriority(piece, Priority.TOP_PRIORITY)
                torrent.setPieceDeadline(piece, 2000 + (piece - firstPiece) * 400)
            }
            val tailCount = minOf(4, lastPiece - firstPiece + 1)
            for (piece in (lastPiece - tailCount + 1)..lastPiece) {
                if (piece >= firstPiece) {
                    torrent.piecePriority(piece, Priority.TOP_PRIORITY)
                    torrent.setPieceDeadline(piece, 3000)
                }
            }

            var lastPersist = 0L
            while (true) {
                val current = readAll(context).firstOrNull { it.id == original.id } ?: return
                if (current.status == "paused") {
                    runCatching { torrent.pause() }
                    return
                }
                val status = torrent.status()
                val progress = status.progress().toDouble().coerceIn(0.0, 1.0)
                val peers = status.numPeers()
                val speed = status.downloadRate().toLong()
                if (System.currentTimeMillis() - lastPersist > 1500) {
                    update(context, original.id) {
                        it.copy(status = "downloading", progress = progress, peers = peers, speedBps = speed)
                    }
                    lastPersist = System.currentTimeMillis()
                }
                if (progress >= 0.9999 && output.exists() && output.length() >= fileSize) {
                    update(context, original.id) {
                        it.copy(status = "completed", progress = 1.0, peers = peers, speedBps = 0L, error = null)
                    }
                    break
                }
                delay(900)
            }
        } catch (error: Throwable) {
            Log.e("VividTorrent", "Torrent job failed: " + original.id, error)
            update(context, original.id) {
                it.copy(status = "failed", speedBps = 0L, error = error.message ?: "Torrent download failed.")
            }
        } finally {
            // Keep the handle registered after pause/completion so resume and delete
            // can control the same libtorrent session without creating duplicate jobs.
        }
    }

    fun list(context: Context): List<Job> = readAll(context).sortedByDescending { it.id }

    fun pause(context: Context, id: String) {
        update(context, id) { it.copy(status = "paused", speedBps = 0L) }
        synchronized(handles) { handles[id] }?.let { runCatching { it.pause() } }
    }

    fun resume(context: Context, id: String) {
        update(context, id) { it.copy(status = "queued", error = null) }
        synchronized(handles) { handles[id] }?.let { runCatching { it.resume() } }
        scope.launch { startQueued(context.applicationContext) }
    }

    fun remove(context: Context, id: String) {
        val job = readAll(context).firstOrNull { it.id == id } ?: return
        synchronized(handles) {
            handles.remove(id)?.let { handle -> runCatching { session?.remove(handle) } }
        }
        File(job.directory).deleteRecursively()
        synchronized(this) {
            saveAll(context, readAll(context).filterNot { it.id == id })
        }
    }

    fun file(context: Context, id: String): File? {
        val job = readAll(context).firstOrNull { it.id == id && it.status == "completed" } ?: return null
        return job.filePath?.let(::File)?.takeIf { it.isFile }
    }
}
