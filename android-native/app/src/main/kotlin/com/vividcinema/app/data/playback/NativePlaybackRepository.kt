package com.vividcinema.app.data.playback

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.appcheck.FirebaseAppCheck
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.TimeUnit

enum class PlaybackServer(val wireId: String, val label: String) {
    PRIMARY("primary", "Vivid Server 1"),
    SECONDARY("secondary", "Vivid Server 2")
}

data class NativeSubtitle(val url: String, val language: String, val label: String, val mimeType: String = "text/vtt")
data class NativePlaybackSource(
    val url: String, val mimeType: String?, val headers: Map<String, String>,
    val subtitles: List<NativeSubtitle>, val title: String, val server: PlaybackServer
)

class NativePlaybackRepository(
    private val auth: FirebaseAuth,
    private val appCheck: FirebaseAppCheck,
    private val resolverUrl: String,
    private val allowedHosts: Set<String>,
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(25, TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).build()
) {
    fun isAllowedMediaUrl(value: String): Boolean = runCatching {
        val uri = URI(value)
        uri.scheme == "https" && uri.host?.lowercase()?.let { it in allowedHosts } == true
    }.getOrDefault(false)

    suspend fun resolve(
        tmdbId: Long, mediaType: String, title: String, server: PlaybackServer,
        season: Int? = null, episode: Int? = null
    ): NativePlaybackSource {
        require(tmdbId > 0) { "This title has no valid catalogue ID." }
        require(mediaType == "movie" || mediaType == "tv") { "Unsupported media type." }
        if (mediaType == "tv") require((season ?: 0) > 0 && (episode ?: 0) > 0) { "Choose a valid season and episode." }
        val endpoint = URI(resolverUrl)
        require(endpoint.scheme == "https" && !endpoint.host.isNullOrBlank() && endpoint.userInfo == null) {
            "Native streaming is not configured yet. The secure Vivid playback resolver must be configured."
        }
        val user = auth.currentUser ?: error("Sign in again to start playback.")
        val idToken = user.getIdToken(false).await().token ?: error("Vivid could not verify your account.")
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        val payload = JSONObject().put("tmdbId", tmdbId).put("mediaType", mediaType)
            .put("title", title.take(200)).put("server", server.wireId)
            .put("season", season ?: JSONObject.NULL).put("episode", episode ?: JSONObject.NULL)
        val request = Request.Builder().url(resolverUrl)
            .header("Authorization", "Bearer " + idToken)
            .header("X-Firebase-AppCheck", appCheckToken)
            .header("X-Vivid-Client", "android-native")
            .post(payload.toString().toRequestBody("application/json".toMediaType())).build()
        val body = withContext(Dispatchers.IO) { http.newCall(request).execute().use {
            if (!it.isSuccessful) error(when (it.code) {
                401, 403 -> "Vivid could not authorize this playback request."
                404 -> "This title is not available on this Vivid server."
                429 -> "Too many playback attempts. Wait a moment and try again."
                else -> "The Vivid streaming server is temporarily unavailable (" + it.code + ")."
            })
            it.body?.string() ?: error("The Vivid streaming server returned an empty response.")
        } }
        val json = JSONObject(body)
        val streamUrl = json.optString("url")
        val streamUri = URI(streamUrl)
        val host = streamUri.host?.lowercase().orEmpty()
        require(streamUri.scheme == "https" && host.isNotBlank() && host in allowedHosts) {
            "The streaming server returned a URL outside Vivid's approved media hosts."
        }
        val subtitles = buildList {
            val array = json.optJSONArray("subtitles") ?: return@buildList
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                val subtitleUrl = item.optString("url")
                val subtitleUri = runCatching { URI(subtitleUrl) }.getOrNull() ?: continue
                val subtitleHost = subtitleUri.host?.lowercase().orEmpty()
                if (subtitleUri.scheme != "https" || subtitleHost !in allowedHosts) continue
                add(NativeSubtitle(subtitleUrl, item.optString("language", "und"),
                    item.optString("label", item.optString("language", "Subtitle")),
                    item.optString("mimeType", "text/vtt")))
            }
        }
        val headers = json.optJSONObject("headers")?.let { values ->
            buildMap {
                val keys = values.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    if (key.equals("User-Agent", true) || key.equals("Referer", true) || key.equals("Origin", true))
                        put(key, values.optString(key).take(512))
                }
            }
        }.orEmpty()
        return NativePlaybackSource(streamUrl, json.optString("mimeType").takeIf { it.isNotBlank() },
            headers, subtitles, json.optString("title").ifBlank { title }, server)
    }
}