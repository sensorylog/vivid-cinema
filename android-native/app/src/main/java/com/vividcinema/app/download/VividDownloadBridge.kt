/*
 * Vivid Cinema native download bridge.
 * GPL-3.0 portions call the Reikai-derived VividDownloadStore.
 */
package com.vividcinema.app.download

import android.content.Context
import android.app.Activity
import android.os.Build
import android.content.pm.PackageManager
import android.content.Intent
import android.webkit.JavascriptInterface
import android.util.Log
import com.vividcinema.app.domain.model.MediaTitle
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Narrow JavaScript bridge used by the bundled Vivid website to control native downloads. */
class VividDownloadBridge(
    private val context: Context,
    private val isTrustedPage: () -> Boolean
) {
    // This must remain a thread-safe in-memory snapshot. Never query WebView
    // (including WebView.url) from an @JavascriptInterface method: Chromium
    // invokes those methods on its dedicated JavaBridge thread.
    private fun trustedPage(): Boolean = isTrustedPage()

    private fun requestDownloadNotifications() {
        val activity = context as? Activity ?: return
        if (Build.VERSION.SDK_INT < 33) return

        // Permission checks and permission UI are both performed on the main
        // thread; the bridge itself is always called from JavaBridge.
        activity.runOnUiThread {
            runCatching {
                if (!activity.isFinishing && !activity.isDestroyed &&
                    activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) {
                    activity.requestPermissions(
                        arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                        NOTIFICATION_PERMISSION_REQUEST
                    )
                }
            }.onFailure {
                Log.w("VividDownloadBridge", "Notification permission prompt unavailable", it)
            }
        }
    }

    @JavascriptInterface
    fun startDownload(payload: String): String = runCatching {
            if (!trustedPage()) throw SecurityException("Untrusted page")
            val json = JSONObject(payload)
            val titleJson = json.optJSONObject("title") ?: json
            val posterUrl = titleJson.optString("posterUrl").takeIf { it.startsWith("https://") }
            val posterPath = posterUrl?.substringAfter("image.tmdb.org/t/p/w500", "")?.takeIf { it.startsWith("/") }
                ?: posterUrl?.substringAfter("image.tmdb.org/t/p/w342", "")?.takeIf { it.startsWith("/") }
            val media = MediaTitle(
                id = titleJson.getInt("id"),
                mediaType = titleJson.optString("mediaType", "movie"),
                title = titleJson.getString("title"),
                overview = titleJson.optString("overview"),
                posterPath = posterPath,
                backdropPath = null,
                releaseDate = titleJson.optString("releaseDate", titleJson.optString("year")),
                voteAverage = titleJson.optDouble("voteAverage", 0.0)
            )
            val headerJson = json.optJSONObject("headers") ?: JSONObject()
            val headers = headerJson.keys().asSequence().associateWith { headerJson.getString(it) }
            val id = runBlocking {
                VividDownloadStore.enqueue(
                    context = context.applicationContext,
                    title = media,
                    url = json.getString("url"),
                    quality = json.optString("quality", "Auto"),
                    sourceName = json.optString("sourceName", "Vivid source"),
                    episodeLabel = json.optString("episodeLabel"),
                    headers = headers
                )
            }
            requestDownloadNotifications()
            JSONObject().put("ok", true).put("id", id)
        }.getOrElse {
            Log.e("VividDownloadBridge", "Invalid download request", it)
            JSONObject().put("ok", false).put("error", "${it.javaClass.simpleName}: ${it.message ?: "Invalid download request"}")
        }.toString()

    @JavascriptInterface
    fun startTorrentDownload(payload: String): String = runCatching {
            if (!trustedPage()) throw SecurityException("Untrusted page")
            val json = JSONObject(payload)
            val titleJson = json.optJSONObject("title") ?: json
            val poster = titleJson.optString("posterUrl").takeIf { it.startsWith("https://") }
            val jobId = VividTorrentDownloadEngine.enqueue(
                context = context,
                magnet = NativeMagnetUri.withFallbackTrackers(
                    json.getString("magnet"),
                    json.optJSONArray("webSeeds")?.let { array ->
                        List(array.length()) { index -> array.optString(index) }
                    }.orEmpty()
                ),
                fileIndex = json.optInt("fileIdx", -1).takeIf { it >= 0 },
                title = titleJson.getString("title"),
                titleId = titleJson.getInt("id"),
                mediaType = titleJson.optString("mediaType", "movie"),
                year = titleJson.optString("year"),
                posterUrl = poster,
                quality = json.optString("quality", "Unspecified"),
                sourceName = json.optString("sourceName", json.optString("provider", "Torrent source")),
                episodeLabel = json.optString("episodeLabel")
            )
            requestDownloadNotifications()
            JSONObject().put("ok", true).put("id", jobId)
        }.getOrElse {
            Log.e("VividDownloadBridge", "Invalid torrent request", it)
            JSONObject().put("ok", false).put("error", "${it.javaClass.simpleName}: ${it.message ?: "Invalid torrent request"}")
        }.toString()

    @JavascriptInterface
    fun getDownloads(): String {
        if (!trustedPage()) return "[]"
        return runCatching {
            val items = runBlocking { VividDownloadStore.list(context) }
            JSONArray().apply {
                items.forEach { item ->
                    val download = item.download
                    put(JSONObject()
                        .put("id", item.id)
                        .put("title", item.metadata.title)
                        .put("titleId", item.metadata.titleId)
                        .put("mediaType", item.metadata.mediaType)
                        .put("year", item.metadata.year)
                        .put("posterUrl", item.metadata.posterUrl)
                        .put("quality", item.metadata.quality)
                        .put("sourceName", item.metadata.sourceName)
                        .put("episodeLabel", item.metadata.episodeLabel)
                        .put("url", item.url)
                        .put("state", download.state)
                        .put("percent", item.percent)
                        .put("bytesDownloaded", item.bytesDownloaded)
                        .put("totalBytes", item.totalBytes)
                        .put("failureReason", download.failureReason))
                }
                VividTorrentDownloadEngine.list(context).forEach { job ->
                    val completedFile = job.filePath?.let(::File)?.takeIf { it.isFile && it.canRead() }
                    val completedBytes = completedFile?.length() ?: 0L
                    put(JSONObject()
                        .put("id", job.id)
                        .put("title", job.title)
                        .put("titleId", job.titleId)
                        .put("mediaType", job.mediaType)
                        .put("year", job.year)
                        .put("posterUrl", job.posterUrl)
                        .put("quality", job.quality)
                        .put("sourceName", job.sourceName)
                        .put("episodeLabel", job.episodeLabel)
                        .put("url", "")
                        .put("transport", "torrent")
                        .put("state", job.status)
                        .put("percent", job.progress * 100.0)
                        .put("bytesDownloaded", completedBytes)
                        .put("totalBytes", completedBytes)
                        .put("peers", job.peers)
                        .put("speedBps", job.speedBps)
                        .put("localFile", completedFile?.absolutePath ?: "")
                        .put("failureReason", job.error ?: ""))
                }
            }.toString()
        }.getOrElse {
            Log.e("VividDownloadBridge", "Could not read download list", it)
            "[]"
        }
    }

    @JavascriptInterface
    fun pauseDownload(id: String) {
        if (trustedPage()) { VividDownloadStore.pause(context, id); VividTorrentDownloadEngine.pause(context, id) }
    }

    @JavascriptInterface
    fun resumeDownload(id: String) {
        if (trustedPage()) { VividDownloadStore.resumeById(context, id); VividTorrentDownloadEngine.resume(context, id) }
    }

    @JavascriptInterface
    fun removeDownload(id: String) {
        if (trustedPage()) { VividDownloadStore.remove(context, id); VividTorrentDownloadEngine.remove(context, id) }
    }

    @JavascriptInterface
    fun playOffline(id: String): Boolean {
        if (!trustedPage()) return false
        val torrentFile = VividTorrentDownloadEngine.file(context, id)
        val request = VividDownloadStore.request(context, id)
        if (torrentFile == null && request == null) return false
        return runCatching {
            val intent = Intent(context, VividOfflinePlayerActivity::class.java)
                .putExtra(VividOfflinePlayerActivity.EXTRA_DOWNLOAD_ID, id)
            if (torrentFile != null) intent.putExtra(VividOfflinePlayerActivity.EXTRA_LOCAL_FILE, torrentFile.absolutePath)
            val activity = context as? Activity ?: return false
            runBlocking(kotlinx.coroutines.Dispatchers.Main.immediate) {
                if (activity.isFinishing || activity.isDestroyed) return@runBlocking false
                activity.startActivity(intent)
                true
            }
        }.getOrDefault(false)
    }

    companion object {
        private const val NOTIFICATION_PERMISSION_REQUEST = 6404
    }
}
