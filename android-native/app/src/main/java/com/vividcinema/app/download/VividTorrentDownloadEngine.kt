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
import java.security.MessageDigest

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
    private val cancelledJobs = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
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
        require(title.isNotBlank() && titleId > 0 && mediaType in setOf("movie", "tv")) {
            "The selected torrent is missing valid Vivid title information."
        }
        val fingerprint = listOf(mediaType, titleId.toString(), episodeLabel, quality, magnet).joinToString("\u0000")
        val id = "vivid-torrent-" + MessageDigest.getInstance("SHA-256")
            .digest(fingerprint.toByteArray(Charsets.UTF_8))
            .take(16).joinToString("") { "%02x".format(it) }
        val app = context.applicationContext
        val directory = File(app.filesDir, "vivid-torrents/" + id)
        val job = Job(
            id, addTrackers(magnet, webSeeds), fileIndex, title, titleId, mediaType, year, posterUrl,
            quality, sourceName, episodeLabel, directory.absolutePath, "queued", 0.0, 0, 0L, null, null
        )
        cancelledJobs.remove(id)
        val shouldStart = synchronized(this) {
            val jobs = readAll(app)
            val index = jobs.indexOfFirst { it.id == id }
            if (index < 0) {
                jobs.add(job)
                saveAll(app, jobs)
                true
            } else {
                val existing = jobs[index]
                if (existing.status == "completed" && existing.filePath?.let(::File)?.isFile == true) {
                    false
                } else {
                    jobs[index] = existing.copy(status = "queued", error = null, speedBps = 0L)
                    saveAll(app, jobs)
                    true
                }
            }
        }
        if (shouldStart) {
            try {
                ContextCompat.startForegroundService(
                    app, Intent(app, VividTorrentDownloadService::class.java)
                )
                scope.launch { startQueued(app) }
            } catch (error: Throwable) {
                update(app, id) { it.copy(status = "failed", error = error.message ?: "Could not start the torrent service.") }
                throw IllegalStateException("Android could not start the torrent download service.", error)
            }
        }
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
        val app = context.applicationContext
        val jobs = synchronized(this) {
            val saved = readAll(app)
            val recovered = saved.map { job ->
                if (job.status == "downloading" || job.status == "finding") {
                    job.copy(status = "queued", speedBps = 0L)
                } else job
            }
            if (recovered != saved) saveAll(app, recovered)
            recovered
        }
        if (jobs.any { it.status == "queued" }) {
            runCatching {
                ContextCompat.startForegroundService(
                    app, Intent(app, VividTorrentDownloadService::class.java)
                )
            }.onFailure { error ->
                Log.e("VividTorrent", "Could not restart pending torrent downloads", error)
            }
            runPending(app)
        }
    }

    fun runPending(context: Context) {
        scope.launch { startQueued(context.applicationContext) }
    }

    private suspend fun startQueued(context: Context) = queueMutex.withLock {
        while (true) {
            val job = readAll(context).firstOrNull { it.status == "queued" } ?: break
            runOne(context, job)
        }
        context.stopService(Intent(context, VividTorrentDownloadService::class.java))
    }

    private fun shouldContinue(context: Context, id: String): Boolean {
        if (cancelledJobs.contains(id)) return false
        val current = readAll(context).firstOrNull { it.id == id } ?: return false
        return current.status != "paused" && current.status != "completed"
    }

    private suspend fun runOne(context: Context, original: Job) {
        if (!shouldContinue(context, original.id)) return
        val directory = File(original.directory).apply { mkdirs() }
        update(context, original.id) { current ->
            if (current.status == "queued") current.copy(status = "finding", error = null) else current
        }
        var activeHandle: TorrentHandle? = null
        try {
            val manager = session(context)
            // Reikai's real metadata-discovery path. Never invent a source or
            // treat a magnet as a downloadable file before metadata arrives.
            val metadata = manager.fetchMagnet(original.magnet, 45, directory)
                ?: throw IllegalStateException("No peers answered for this torrent.")
            if (!shouldContinue(context, original.id)) return

            val info = TorrentInfo(metadata)
            var torrent = manager.find(info.infoHash())?.takeIf { it.isValid }
            if (torrent == null) {
                manager.download(info, directory)
                val until = System.currentTimeMillis() + 20_000
                while ((torrent == null || !torrent.isValid) &&
                    System.currentTimeMillis() < until && shouldContinue(context, original.id)
                ) {
                    torrent = manager.find(info.infoHash())?.takeIf { it.isValid }
                    if (torrent == null) delay(250)
                }
            }
            if (!shouldContinue(context, original.id)) {
                torrent?.let { runCatching { it.pause() } }
                return
            }
            activeHandle = torrent?.takeIf { it.isValid }
                ?: throw IllegalStateException("Torrent did not start.")
            synchronized(handles) { handles[original.id] = activeHandle!! }
            activeHandle!!.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD)

            val files = info.files()
            val selected = VividTorrentFileSelection.select(
                files.numFiles(), original.fileIndex,
                { files.fileSize(it) }, { files.fileName(it) }
            )
            for (index in 0 until files.numFiles()) {
                activeHandle!!.filePriority(index, if (index == selected) Priority.DEFAULT else Priority.IGNORE)
            }
            activeHandle!!.resume()

            val relativePath = files.filePath(selected)
            val root = directory.canonicalFile
            val output = File(directory, relativePath).canonicalFile
            require(output.path.startsWith(root.path + File.separator)) {
                "The torrent contains an unsafe file path."
            }
            val fileSize = files.fileSize(selected)
            require(fileSize > 0L) { "The selected torrent video is empty." }
            output.parentFile?.mkdirs()

            // A pause/removal may arrive while metadata is being fetched. Do not
            // overwrite that user's action with a later "downloading" state.
            if (!shouldContinue(context, original.id)) {
                runCatching { activeHandle!!.pause() }
                return
            }
            update(context, original.id) { current ->
                if (current.status == "paused") current
                else current.copy(status = "downloading", filePath = output.absolutePath, error = null)
            }

            // Keep Reikai's startup strategy: prioritise the head and tail
            // pieces so playback/container indexes become available early.
            val pieceLength = info.pieceLength().toLong()
            require(pieceLength > 0L) { "The torrent has an invalid piece size." }
            val fileOffset = files.fileOffset(selected)
            val firstPiece = (fileOffset / pieceLength).toInt()
            val lastPiece = ((fileOffset + fileSize - 1) / pieceLength).toInt()
            val headCount = minOf(8, lastPiece - firstPiece + 1)
            for (piece in firstPiece until firstPiece + headCount) {
                activeHandle!!.piecePriority(piece, Priority.TOP_PRIORITY)
                activeHandle!!.setPieceDeadline(piece, 2000 + (piece - firstPiece) * 400)
            }
            val tailCount = minOf(4, lastPiece - firstPiece + 1)
            for (piece in (lastPiece - tailCount + 1)..lastPiece) {
                if (piece >= firstPiece) {
                    activeHandle!!.piecePriority(piece, Priority.TOP_PRIORITY)
                    activeHandle!!.setPieceDeadline(piece, 3000)
                }
            }

            var lastPersist = 0L
            while (shouldContinue(context, original.id)) {
                val status = activeHandle!!.status()
                val progress = status.progress().toDouble().coerceIn(0.0, 1.0)
                val peers = status.numPeers()
                val speed = status.downloadRate().toLong()
                if (System.currentTimeMillis() - lastPersist > 1500) {
                    update(context, original.id) { current ->
                        if (current.status == "paused") current
                        else current.copy(status = "downloading", progress = progress, peers = peers, speedBps = speed)
                    }
                    lastPersist = System.currentTimeMillis()
                }
                if (progress >= 0.9999 && output.isFile && output.length() >= fileSize) {
                    update(context, original.id) { current ->
                        if (current.status == "paused") current
                        else current.copy(status = "completed", progress = 1.0, peers = peers, speedBps = 0L, error = null)
                    }
                    break
                }
                delay(900)
            }
        } catch (error: Throwable) {
            Log.e("VividTorrent", "Torrent job failed: " + original.id, error)
            val stillPresent = readAll(context).any { it.id == original.id }
            if (stillPresent && shouldContinue(context, original.id)) {
                update(context, original.id) {
                    it.copy(status = "failed", speedBps = 0L, error = error.message ?: "Torrent download failed.")
                }
            }
        } finally {
            val current = readAll(context).firstOrNull { it.id == original.id }
            if (current == null || current.status == "completed" || current.status == "failed") {
                synchronized(handles) { handles.remove(original.id) }
                activeHandle?.let { handle -> runCatching { session?.remove(handle) } }
            } else if (current.status == "paused") {
                activeHandle?.let { handle -> runCatching { handle.pause() } }
            }
        }
    }

    fun list(context: Context): List<Job> = readAll(context).sortedByDescending { it.id }

    fun pause(context: Context, id: String) {
        val exists = readAll(context).any { it.id == id }
        if (!exists) return
        update(context, id) { current ->
            if (current.status == "completed" || current.status == "failed") current
            else current.copy(status = "paused", speedBps = 0L)
        }
        synchronized(handles) { handles[id] }?.let { runCatching { it.pause() } }
    }

    fun resume(context: Context, id: String) {
        val job = readAll(context).firstOrNull { it.id == id } ?: return
        if (job.status == "completed") return
        cancelledJobs.remove(id)
        update(context, id) { current ->
            if (current.status == "completed") current
            else current.copy(status = "queued", error = null, speedBps = 0L)
        }
        synchronized(handles) { handles[id] }?.let { runCatching { it.resume() } }
        runCatching {
            ContextCompat.startForegroundService(
                context.applicationContext,
                Intent(context.applicationContext, VividTorrentDownloadService::class.java)
            )
        }
        scope.launch { startQueued(context.applicationContext) }
    }

    fun remove(context: Context, id: String) {
        val app = context.applicationContext
        val job = readAll(app).firstOrNull { it.id == id } ?: return
        cancelledJobs.add(id)
        synchronized(handles) {
            handles.remove(id)?.let { handle -> runCatching { session?.remove(handle) } }
        }
        synchronized(this) {
            saveAll(app, readAll(app).filterNot { it.id == id })
        }
        File(job.directory).deleteRecursively()
    }

    fun file(context: Context, id: String): File? {
        val job = readAll(context).firstOrNull { it.id == id && it.status == "completed" } ?: return null
        val root = File(job.directory).canonicalFile
        val file = job.filePath?.let(::File)?.let { runCatching { it.canonicalFile }.getOrNull() } ?: return null
        return file.takeIf { it.isFile && it.path.startsWith(root.path + File.separator) }
    }
}
