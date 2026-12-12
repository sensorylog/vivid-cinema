/*
 * Vivid Cinema native download bridge.
 * GPL-3.0 portions call the Reikai-derived VividDownloadStore.
 */
package com.vividcinema.app.download

import android.content.Context
import android.content.Intent
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.util.Log
import com.vividcinema.app.domain.model.MediaTitle
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject

/** Narrow JavaScript bridge used by the bundled Vivid website to control native downloads. */
class VividDownloadBridge(
    private val context: Context,
    private val webView: WebView
) {
    private fun trustedPage(): Boolean =
        webView.url?.startsWith("https://vivid-cinema.pages.dev/", true) == true ||
            webView.url?.startsWith("https://www.vivid-cinema.pages.dev/", true) == true

    @JavascriptInterface
    fun startDownload(payload: String): String {
        if (!trustedPage()) return JSONObject().put("ok", false).put("error", "Untrusted page").toString()
        return runCatching {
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
            val id = VividDownloadStore.enqueue(
                context = context,
                title = media,
                url = json.getString("url"),
                quality = json.optString("quality", "Auto"),
                sourceName = json.optString("sourceName", "Vivid source"),
                episodeLabel = json.optString("episodeLabel"),
                headers = headers
            )
            JSONObject().put("ok", true).put("id", id).toString()
        }.getOrElse {
            Log.e("VividDownloadBridge", "Invalid download request", it)
            JSONObject().put("ok", false).put("error", it.message ?: "Invalid download request").toString()
        }
    }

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
            }.toString()
        }.getOrElse {
            Log.e("VividDownloadBridge", "Could not read download list", it)
            "[]"
        }
    }

    @JavascriptInterface
    fun pauseDownload(id: String) {
        if (trustedPage()) VividDownloadStore.pause(context, id)
    }

    @JavascriptInterface
    fun resumeDownload(id: String) {
        if (trustedPage()) VividDownloadStore.resumeById(context, id)
    }

    @JavascriptInterface
    fun removeDownload(id: String) {
        if (trustedPage()) VividDownloadStore.remove(context, id)
    }

    @JavascriptInterface
    fun playOffline(id: String): Boolean {
        if (!trustedPage()) return false
        val request = VividDownloadStore.request(context, id) ?: return false
        return runCatching {
            context.startActivity(
                Intent(context, VividOfflinePlayerActivity::class.java)
                    .putExtra(VividOfflinePlayerActivity.EXTRA_DOWNLOAD_ID, id)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
            true
        }.getOrDefault(false)
    }
}
