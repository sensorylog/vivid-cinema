package com.vividcinema.app.data.download

import android.content.Context
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.withContext
import torrentsearch.TorrentSearch
import torrentsearch.models.Category
import torrentsearch.models.TorrentDescription
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * On-device equivalent of the Windows torrent-search flow. Search results are
 * kept in memory and only a result selected by the signed-in Vivid profile can
 * be handed to libtorrent. The app never hosts or proxies torrent payloads.
 */
internal class NativeTorrentDiscoveryRepository(context: Context) {
    private val appContext = context.applicationContext
    private val search = TorrentSearch(httpClient = HttpClient(OkHttp)).apply {
        // Nyaa is disabled by this library by default; Vivid needs it for anime releases.
        enableProvider(name = "nyaa", apiKey = null)
    }
    private val selected = ConcurrentHashMap<String, TorrentDescription>()

    suspend fun find(
        contentId: String,
        profileId: String,
        displayTitle: String
    ): List<OfflineReleaseOption> = withContext(Dispatchers.IO) {
        require(profileId.isNotBlank()) { "The local download session is unavailable. Please try again." }
        require(displayTitle.isNotBlank()) { "This title could not be identified." }
        val parts = contentId.split(":")
        require(parts.size >= 2 && parts[0] in setOf("movie", "tv") && parts[1].toLongOrNull() != null) {
            "This title could not be identified for download."
        }
        val mediaType = parts[0]
        val tmdbId = parts[1].toIntOrNull()
        val season = parts.firstOrNull { it.startsWith("s") && it.drop(1).toIntOrNull() != null }?.drop(1)?.toIntOrNull()
        val episode = parts.firstOrNull { it.startsWith("e") && it.drop(1).toIntOrNull() != null }?.drop(1)?.toIntOrNull()
        val query = buildString {
            append(displayTitle.trim())
            if (mediaType == "tv" && season != null) {
                append(" S").append(season.toString().padStart(2, '0'))
                if (episode != null) append("E").append(episode.toString().padStart(2, '0'))
            }
        }
        val result = search.search {
            content = query
            category = if (mediaType == "tv") Category.TV else Category.MOVIES
            if (tmdbId != null) this.tmdbId = tmdbId
            limit = 60
        }
        val found = result.torrents(cancelOnComplete = true).toList()
        val unresolved = found.filterNot { it.isResolved }
        val resolved = if (unresolved.isNotEmpty()) search.resolve(unresolved).resolved else emptyList()
        val all = (found.filter { it.isResolved } + resolved)
            .distinctBy { it.hash ?: it.magnetUrl ?: (it.provider + it.title) }
            .filter { torrent ->
                !torrent.magnetUrl.isNullOrBlank() && (torrent.seeds > 0 || torrent.peers > 0) &&
                    matchesNativeTorrentRelease(
                        title = displayTitle,
                        mediaType = mediaType,
                        resultTitle = torrent.title,
                        season = season,
                        episode = episode
                    )
            }
            .sortedWith(compareByDescending<TorrentDescription> { it.seeds }.thenByDescending { qualityRank(it.title) })
            .take(30)

        selected.clear()
        all.map { torrent ->
            val id = UUID.randomUUID().toString()
            selected[id] = torrent
            OfflineReleaseOption(
                id = "discovered:$id",
                quality = qualityLabel(torrent.title),
                sizeBytes = torrent.size.coerceAtLeast(0L),
                sourceType = "magnet"
            )
        }
    }

    fun take(releaseId: String): TorrentDescription {
        require(releaseId.startsWith("discovered:")) { "Choose one of the search results first." }
        return selected.remove(releaseId.removePrefix("discovered:"))
            ?: throw IllegalStateException("That search result has expired. Search again and choose a release.")
    }

    private fun qualityRank(title: String): Int = when {
        Regex("2160p|4k", RegexOption.IGNORE_CASE).containsMatchIn(title) -> 4
        Regex("1080p", RegexOption.IGNORE_CASE).containsMatchIn(title) -> 3
        Regex("720p", RegexOption.IGNORE_CASE).containsMatchIn(title) -> 2
        Regex("480p|576p", RegexOption.IGNORE_CASE).containsMatchIn(title) -> 1
        else -> 0
    }

    private fun qualityLabel(title: String): String {
        val quality = Regex("(?i)(2160p|1080p|720p|576p|480p|4k)").find(title)?.value?.uppercase()
        val codec = Regex("(?i)(HEVC|x265|x264|AV1)").find(title)?.value?.uppercase()
        val source = Regex("(?i)(WEB-DL|WEBRIP|BLURAY|BRRIP|HDR)").find(title)?.value?.uppercase()
        return listOfNotNull(quality, codec, source).distinct().joinToString(" · ").ifBlank { "Available" }
    }

    fun close() { search.dispose() }
}
