package com.vividcinema.app.data.download

import android.content.Context
import androidx.media3.exoplayer.offline.Download
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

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
    private val recoveryMutex = Mutex()
    @Volatile private var recoveredProfileId: String? = null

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
        restorePending(grant.profileId)
        return VividDownloadStore.enqueue(appContext, grant, displayTitle ?: grant.title)
    }

    suspend fun enqueueAuthorizedAdaptive(grant: OfflineDownloadGrant, displayTitle: String? = null): String {
        require(grant.sourceType.lowercase() in setOf("hls", "dash")) {
            "This release is not an HLS or DASH stream."
        }
        restorePending(grant.profileId)
        return VividDownloadStore.enqueue(appContext, grant, displayTitle ?: grant.title)
    }

    suspend fun list(profileId: String): List<VividDownloadStore.Item> =
        VividDownloadStore.list(appContext).filter { it.meta.grant.profileId == profileId }

    fun pause(id: String) = VividDownloadStore.pause(appContext, id)

    suspend fun resume(id: String, profileId: String) {
        restorePending(profileId)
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

    /** Recover only the active profile's jobs; all other profiles stay stopped. */
    suspend fun restorePending(profileId: String) {
        if (profileId.isBlank() || profileId == "device-local") {
            pauseAll()
            return
        }
        recoveryMutex.withLock {
            if (recoveredProfileId == profileId) return@withLock
            val allItems = VividDownloadStore.list(appContext)
            for (item in allItems) {
                val state = item.download.state
                val pending = state == Download.STATE_QUEUED ||
                    state == Download.STATE_DOWNLOADING ||
                    state == Download.STATE_RESTARTING ||
                    (state == Download.STATE_STOPPED && item.download.stopReason == 0)
                if (item.meta.grant.profileId != profileId) {
                    if (pending) VividDownloadStore.pause(appContext, item.id)
                    continue
                }
                // Preserve an explicit user pause and leave failed jobs for manual Retry.
                if (!pending) continue
                try {
                    val renewed = requireAuthorization().authorize(
                        item.meta.grant.contentId, profileId, item.meta.grant.releaseId
                    )
                    VividDownloadStore.resume(appContext, item, renewed, resumeNow = false)
                } catch (_: Exception) {
                    VividDownloadStore.pause(appContext, item.id)
                }
            }
            VividDownloadStore.resumeAll(appContext)
            recoveredProfileId = profileId
        }
    }

    fun pauseAll() {
        recoveredProfileId = null
        VividDownloadStore.pauseAll(appContext)
    }

    private fun requireAuthorization(): DownloadAuthorizationRepository =
        authorization ?: error("Vivid could not verify offline-download permission. Sign in and try again.")

    companion object {
        const val DOWNLOADS_DISABLED_MESSAGE = "No downloads have been added yet."
    }
}

fun offlineSeasonContentId(id: Any, season: Int): String = "tv:$id:s$season"
fun offlineEpisodeContentId(id: Any, season: Int, episode: Int): String = "tv:$id:s$season:e$episode"
