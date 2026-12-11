package com.vividcinema.app.data.download

import android.content.Context

/** Compatibility boundary only: this class intentionally owns no transfer engine. */
data class OfflineReleaseSearchResult(
    val releases: List<OfflineReleaseOption>,
    val message: String? = null,
    val providersChecked: Int = 0,
    val providersSucceeded: Int = 0
)

class NativeDownloadRepository(
    @Suppress("UNUSED_PARAMETER") context: Context,
    private val authorization: DownloadAuthorizationRepository? = null
) {
    fun restoreTorrentTransfers() = Unit

    suspend fun availableOfflineReleases(
        @Suppress("UNUSED_PARAMETER") contentId: String,
        @Suppress("UNUSED_PARAMETER") profileId: String,
        @Suppress("UNUSED_PARAMETER") displayTitle: String,
        @Suppress("UNUSED_PARAMETER") isAnime: Boolean = false
    ) = OfflineReleaseSearchResult(emptyList(), DOWNLOADS_DISABLED_MESSAGE)

    suspend fun enqueueDiscoveredTorrent(
        @Suppress("UNUSED_PARAMETER") contentId: String,
        @Suppress("UNUSED_PARAMETER") profileId: String,
        @Suppress("UNUSED_PARAMETER") releaseId: String,
        @Suppress("UNUSED_PARAMETER") displayTitle: String
    ): String = unavailable()

    suspend fun authorizeOffline(contentId: String, profileId: String, releaseId: String): OfflineDownloadGrant =
        (authorization ?: error(DOWNLOADS_DISABLED_MESSAGE)).authorize(contentId, profileId, releaseId)

    suspend fun enqueueAuthorizedTorrent(
        @Suppress("UNUSED_PARAMETER") grant: OfflineDownloadGrant,
        @Suppress("UNUSED_PARAMETER") displayTitle: String? = null
    ): String = unavailable()

    suspend fun enqueueAuthorizedFile(
        @Suppress("UNUSED_PARAMETER") grant: OfflineDownloadGrant,
        @Suppress("UNUSED_PARAMETER") displayTitle: String? = null
    ): String = unavailable()

    suspend fun enqueueAuthorizedAdaptive(
        @Suppress("UNUSED_PARAMETER") grant: OfflineDownloadGrant,
        @Suppress("UNUSED_PARAMETER") displayTitle: String? = null
    ): String = unavailable()

    private fun unavailable(): Nothing = error(DOWNLOADS_DISABLED_MESSAGE)

    companion object {
        const val DOWNLOADS_DISABLED_MESSAGE =
            "Android downloads are temporarily paused while Vivid replaces the old download engine."
    }
}

fun offlineSeasonContentId(id: Any, season: Int): String = "tv:$id:s$season"
fun offlineEpisodeContentId(id: Any, season: Int, episode: Int): String = "tv:$id:s$season:e$episode"
