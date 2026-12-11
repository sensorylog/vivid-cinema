package com.vividcinema.app.data.download

import android.content.Context
import androidx.media3.exoplayer.offline.Download

data class OfflineReleaseSearchResult(
    val releases: List<OfflineReleaseOption>,
    val message: String? = null,
    val providersChecked: Int = 0,
    val providersSucceeded: Int = 0
)

/** Vivid authorization and UI adapter over the Reikai Media3 transfer engine. */
class NativeDownloadRepository(
    context: Context,
    private val authorization: DownloadAuthorizationRepository? = null
) {
    private val appContext = context.applicationContext

    suspend fun availableOfflineReleases(
        contentId: String,
        profileId: String,
        @Suppress("UNUSED_PARAMETER") displayTitle: String,
        @Suppress("UNUSED_PARAMETER") isAnime: Boolean = false
    ): OfflineReleaseSearchResult {
        val releases = requireAuthorization().listReleases(contentId, profileId).filter {
            it.sourceType.lowercase() in setOf("https", "direct", "file", "hls", "dash")
        }
        return OfflineReleaseSearchResult(releases, if (releases.isEmpty()) "No approved offline releases are available." else null)
    }

    suspend fun authorizeOffline(contentId: String, profileId: String, releaseId: String): OfflineDownloadGrant =
        requireAuthorization().authorize(contentId, profileId, releaseId)

    suspend fun enqueueAuthorizedFile(grant: OfflineDownloadGrant, displayTitle: String? = null): String {
        require(grant.sourceType.lowercase() in setOf("https", "direct", "file")) {
            "This release is not a direct HTTPS video."
        }
        return VividDownloadStore.enqueue(appContext, grant, displayTitle ?: grant.title)
    }

    suspend fun enqueueAuthorizedAdaptive(grant: OfflineDownloadGrant, displayTitle: String? = null): String {
        require(grant.sourceType.lowercase() in setOf("hls", "dash")) {
            "This release is not an HLS or DASH stream."
        }
        return VividDownloadStore.enqueue(appContext, grant, displayTitle ?: grant.title)
    }

    suspend fun list(profileId: String): List<VividDownloadStore.Item> =
        VividDownloadStore.list(appContext).filter { it.meta.grant.profileId == profileId }

    fun pause(id: String) = VividDownloadStore.pause(appContext, id)

    suspend fun resume(id: String, profileId: String) {
        val item = list(profileId).firstOrNull { it.id == id }
            ?: error("This download does not belong to the active profile.")
        // A grant is intentionally short-lived. Re-authorize against the current
        // server record when resuming rather than trying to reuse an expired token.
        val renewed = requireAuthorization().authorize(item.meta.grant.contentId, profileId, item.meta.grant.releaseId)
        VividDownloadStore.resume(appContext, item, renewed)
    }

    suspend fun remove(id: String, profileId: String) {
        val item = list(profileId).firstOrNull { it.id == id }
            ?: error("This download does not belong to the active profile.")
        VividDownloadStore.remove(appContext, item.id)
    }

    /** Revalidate every unfinished grant before allowing Media3's persisted queue to run. */
    suspend fun restorePending(profileId: String) {
        if (profileId.isBlank() || profileId == "device-local") return
        val pending = list(profileId).filter {
            it.download.state != Download.STATE_COMPLETED && it.download.state != Download.STATE_REMOVING
        }
        for (item in pending) {
            try {
                val renewed = requireAuthorization().authorize(item.meta.grant.contentId, profileId, item.meta.grant.releaseId)
                VividDownloadStore.resume(appContext, item, renewed, resumeNow = false)
            } catch (_: Exception) {
                VividDownloadStore.pause(appContext, item.id)
            }
        }
        VividDownloadStore.resumeAll(appContext)
    }

    private fun requireAuthorization(): DownloadAuthorizationRepository =
        authorization ?: error("Vivid could not verify offline-download permission. Sign in and try again.")

    /** Kept as a no-op for older activity call sites; no torrent transfer runtime is included. */
    fun restoreTorrentTransfers() = Unit

    companion object {
        const val DOWNLOADS_DISABLED_MESSAGE = "No downloads have been added yet."
    }
}

fun offlineSeasonContentId(id: Any, season: Int): String = "tv:$id:s$season"
fun offlineEpisodeContentId(id: Any, season: Int, episode: Int): String = "tv:$id:s$season:e$episode"
