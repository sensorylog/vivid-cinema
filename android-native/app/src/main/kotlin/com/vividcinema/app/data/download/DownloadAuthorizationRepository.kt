package com.vividcinema.app.data.download

import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class OfflineDownloadGrant(
    val contentId: String,
    val releaseId: String,
    val profileId: String,
    val providerId: String,
    val sourceType: String,
    val sourceUrl: String,
    val allowedHosts: Set<String>,
    val title: String,
    val quality: String,
    val sizeBytes: Long,
    val fileName: String,
    val mimeType: String,
    val grant: String,
    val expiresAtEpochMs: Long,
    val sourceExpiresAtEpochMs: Long,
    val expectedSha256: String? = null,
    val headers: Map<String, String> = emptyMap()
) {
    fun isValidNow(now: Long = System.currentTimeMillis()): Boolean = grant.isNotBlank() && expiresAtEpochMs > now
}

/**
 * Obtains and renews offline permission from the Vivid server. Client-side flags
 * are never treated as proof of rights; the server checks Firebase Auth,
 * App Check and the provider-managed Firestore authorization record.
 */
data class OfflineReleaseOption(val id: String, val quality: String, val sizeBytes: Long, val sourceType: String)

class DownloadAuthorizationRepository(
    private val auth: FirebaseAuth,
    private val appCheck: FirebaseAppCheck,
    private val apiOrigin: String = "https://vivid-cinema.pages.dev"
) {
    @Volatile private var externalIdTokenProvider: (suspend () -> String?)? = null

    /** Uses the website's already-authenticated Firebase session inside the native app. */
    fun setExternalIdTokenProvider(provider: (suspend () -> String?)?) {
        externalIdTokenProvider = provider
    }

    private suspend fun currentIdToken(): String {
        val websiteToken = externalIdTokenProvider?.invoke()?.takeIf { it.isNotBlank() }
        if (websiteToken != null) return websiteToken

        // Guest downloads use Firebase's anonymous identity. This is invisible to
        // the viewer, remains device-local, and lets the server rate-limit and bind
        // short-lived grants without creating a Vivid account or viewing profile.
        // No website profile token means this request is a guest download.
        // A stale native account session must not be sent with profileId="guest":
        // the server correctly rejects that identity/profile mismatch.
        val current = auth.currentUser
        val guest = if (current?.isAnonymous == true) {
            current
        } else {
            if (current != null) auth.signOut()
            auth.signInAnonymously().await().user
        } ?: error("Vivid could not start a secure guest download session. Please retry.")
        return guest.getIdToken(false).await().token
            ?: error("Your guest download session needs refreshing. Please retry.")
    }
    suspend fun listReleases(contentId: String, profileId: String): List<OfflineReleaseOption> {
        require(contentId.isNotBlank() && contentId.length <= 180)
        val idToken = currentIdToken()
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        return withContext(Dispatchers.IO) {
            val body = JSONObject().put("action", "list").put("contentId", contentId).put("profileId", profileId)
            val connection = (URL(apiOrigin.trimEnd('/') + "/api/download-authorization").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"; connectTimeout = 12_000; readTimeout = 15_000; doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Authorization", "Bearer " + idToken)
                setRequestProperty("X-Vivid-Client", "android-native")
                setRequestProperty("X-Firebase-AppCheck", appCheckToken)
            }
            try {
                connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val response = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
                if (status !in 200..299 || !response.optBoolean("ok", false)) {
                    throw IllegalStateException(response.optString("message").ifBlank { "No approved offline releases are available." })
                }
                val releases = response.getJSONArray("releases")
                buildList {
                    for (index in 0 until releases.length()) {
                        val item = releases.getJSONObject(index)
                        add(OfflineReleaseOption(item.getString("id"), item.optString("quality", "Available"),
                            item.optLong("sizeBytes"), item.optString("sourceType")))
                    }
                }
            } finally { connection.disconnect() }
        }
    }

    suspend fun authorize(contentId: String, profileId: String, releaseId: String): OfflineDownloadGrant =
        request("authorize", contentId, profileId, null, releaseId)

    suspend fun revalidate(grant: OfflineDownloadGrant): OfflineDownloadGrant {
        require(grant.isValidNow()) { "This offline permission has expired. Request it again." }
        return request("validate", grant.contentId, grant.profileId, grant.grant, grant.releaseId)
    }

    private suspend fun request(
        action: String,
        contentId: String,
        profileId: String,
        existingGrant: String?,
        releaseId: String
    ): OfflineDownloadGrant {
        require(contentId.isNotBlank() && contentId.length <= 180)
        require(profileId.isNotBlank() && profileId.length <= 128)
        val idToken = currentIdToken()
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        return withContext(Dispatchers.IO) {
            val body = JSONObject()
                .put("action", action)
                .put("contentId", contentId)
                .put("profileId", profileId)
                .put("releaseId", releaseId)
            if (!existingGrant.isNullOrBlank()) body.put("grant", existingGrant)
            val connection = (URL(apiOrigin.trimEnd('/') + "/api/download-authorization").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 12_000
                readTimeout = 15_000
                doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Authorization", "Bearer " + idToken)
                setRequestProperty("X-Vivid-Client", "android-native")
                setRequestProperty("X-Firebase-AppCheck", appCheckToken)
            }
            try {
                connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val response = runCatching { JSONObject(responseText) }.getOrElse { JSONObject() }
                if (status !in 200..299 || !response.optBoolean("ok", false)) {
                    throw IllegalStateException(response.optString("message").ifBlank {
                        "Vivid could not verify offline-download permission."
                    })
                }
                val source = response.getJSONObject("source")
                val hosts = source.optJSONArray("allowedHosts")
                val requestHeaders = source.optJSONObject("headers") ?: source.optJSONObject("requestHeaders") ?: JSONObject()
                val allowedHosts = buildSet {
                    if (hosts != null) for (index in 0 until hosts.length()) {
                        hosts.optString(index).takeIf { it.isNotBlank() }?.let(::add)
                    }
                }
                OfflineDownloadGrant(
                    contentId = source.getString("contentId"),
                    releaseId = source.optString("releaseId", releaseId),
                    profileId = profileId,
                    providerId = source.getString("providerId"),
                    sourceType = source.getString("sourceType"),
                    sourceUrl = source.getString("sourceUrl"),
                    allowedHosts = allowedHosts,
                    title = source.optString("title", contentId),
                    quality = source.optString("quality", "Available"),
                    sizeBytes = source.optLong("sizeBytes"),
                    fileName = source.optString("fileName"),
                    mimeType = source.optString("mimeType"),
                    grant = response.getString("grant"),
                    expiresAtEpochMs = response.getLong("expiresAt"),
                    sourceExpiresAtEpochMs = source.optLong("sourceExpiresAt", response.getLong("expiresAt")),
                    expectedSha256 = parseOptionalSha256(
                        source.opt("sha256")?.takeUnless { it == JSONObject.NULL }?.toString()
                    ),
                    headers = requestHeaders.keys().asSequence().associateWith { requestHeaders.getString(it) }
                )
            } finally {
                connection.disconnect()
            }
        }
    }
}


internal fun adaptiveManifestMimeType(sourceType: String): String = when (sourceType.lowercase()) {
    "hls" -> "application/vnd.apple.mpegurl"
    "dash" -> "application/dash+xml"
    else -> throw IllegalArgumentException("Unsupported adaptive offline source type.")
}


internal fun parseOptionalSha256(value: String?): String? {
    val normalized = value?.trim().orEmpty()
    require(normalized.isEmpty() || normalized.matches(Regex("[a-f0-9]{64}", RegexOption.IGNORE_CASE))) {
        "The provider supplied an invalid SHA-256 checksum."
    }
    return normalized.lowercase().ifBlank { null }
}

internal fun offlineSeasonContentId(seriesId: Long, season: Int): String {
    require(seriesId > 0L && season in 0..999) { "A valid series and season are required." }
    return "tv:$seriesId:s$season"
}

internal fun offlineEpisodeContentId(seriesId: Long, season: Int, episode: Int): String {
    require(seriesId > 0L && season in 0..999 && episode in 1..999) {
        "A valid series, season and episode are required."
    }
    return "tv:$seriesId:s$season:e$episode"
}
