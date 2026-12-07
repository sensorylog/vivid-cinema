package com.vividcinema.app.data.download

import com.vividcinema.app.BuildConfig
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.dnsoverhttps.DnsOverHttps
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.net.InetAddress
import java.net.UnknownHostException
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import torrentsearch.TorrentSearch
import torrentsearch.models.Category
import torrentsearch.models.ProviderResult
import torrentsearch.models.TorrentDescription
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Android's carrier DNS can intermittently fail for individual public indexers.
 * Try the system resolver first, then retry that hostname through Cloudflare DoH.
 * The DoH endpoint itself is bootstrapped by IP so this fallback does not depend
 * on resolving cloudflare-dns.com through the resolver that just failed.
 */
private val resilientTorrentDns: Dns by lazy {
    val doh = DnsOverHttps.Builder()
        .client(OkHttpClient())
        .url("https://cloudflare-dns.com/dns-query".toHttpUrl())
        .bootstrapDnsHosts(
            InetAddress.getByName("1.1.1.1"),
            InetAddress.getByName("1.0.0.1")
        )
        .build()
    Dns { hostname ->
        try {
            Dns.SYSTEM.lookup(hostname)
        } catch (systemFailure: UnknownHostException) {
            runCatching { doh.lookup(hostname) }
                .getOrElse { throw systemFailure }
        }
    }
}

/**
 * Device-local release discovery for the Android download flow.
 *
 * This is deliberately independent of Vivid account/profile state. The user
 * chooses a title in Vivid, searches available indexers, selects a release,
 * and hands that selected magnet to the native transfer engine.
 */
internal data class OfflineReleaseSearchResult(
    val releases: List<OfflineReleaseOption>,
    val message: String? = null,
    val providersChecked: Int = 0,
    val providersSucceeded: Int = 0
)

internal class NativeTorrentDiscoveryRepository {
    private val http = HttpClient(OkHttp) {
        engine {
            config { dns(resilientTorrentDns) }
        }
        install(HttpTimeout) {
            connectTimeoutMillis = 8_000
            requestTimeoutMillis = 18_000
            socketTimeoutMillis = 18_000
        }
    }
    private val search = TorrentSearch(httpClient = http).apply {
        // The library's default public movie/TV providers stay enabled.
        // Nyaa is disabled by default, so explicitly include it for anime.
        enableProvider(name = "nyaa", apiKey = null)
    }
    private data class SelectedRelease(val torrent: TorrentDescription, val createdAtEpochMs: Long)
    private val selected = ConcurrentHashMap<String, SelectedRelease>()
    private val imdbIdCache = ConcurrentHashMap<String, String>()

    suspend fun find(
        contentId: String,
        profileId: String,
        displayTitle: String,
        isAnime: Boolean = false
    ): OfflineReleaseSearchResult = withContext(Dispatchers.IO) {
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

        // IMDb identity unlocks providers such as EZTV and improves movie
        // matching on YTS. If TMDB is unavailable, title-based providers still
        // run normally; this lookup is an enhancement, never a hard gate.
        val imdbId = if (isAnime) null else tmdbId?.let { lookupImdbId(mediaType, it) }
        // Collect providers independently and retain partial successes. A single
        // slow indexer must never hold the whole search open for minutes.
        val providerResults = mutableListOf<ProviderResult>()
        val providerSearchTimedOut = withTimeoutOrNull(30_000) {
            search.search {
                content = query
                category = when {
                    isAnime -> Category.ANIME
                    mediaType == "tv" -> Category.TV
                    else -> Category.MOVIES
                }
                if (!isAnime && tmdbId != null) this.tmdbId = tmdbId
                if (!imdbId.isNullOrBlank()) this.imdbId = imdbId
                limit = 60
            }.providerResults(cancelOnComplete = false).collect { providerResults += it }
            false
        } ?: true

        val successfulProviders = providerResults.filterIsInstance<ProviderResult.Success>()
        val providerErrors = providerResults.filterIsInstance<ProviderResult.Error>()
        val found = successfulProviders.flatMap { it.torrents }
        val unresolved = found.filterNot { it.isResolved }
        val resolution = if (unresolved.isNotEmpty()) {
            withTimeoutOrNull(12_000) { runCatching { search.resolve(unresolved) }.getOrNull() }
        } else null
        val all = (found.filter { it.isResolved } + resolution?.resolved.orEmpty())
            .distinctBy { it.hash?.takeIf(String::isNotBlank) ?: it.magnetUrl ?: (it.provider + it.title) }
        val withMagnet = all.filter { it.magnetUrl?.trim()?.startsWith("magnet:?", ignoreCase = true) == true }
        val matched = withMagnet.filter { torrent ->
            matchesNativeTorrentRelease(
                title = displayTitle,
                mediaType = mediaType,
                resultTitle = torrent.title,
                season = season,
                episode = episode,
                expectedImdbId = imdbId,
                resultImdbId = torrent.imdbId
            )
        }.sortedWith(
            compareByDescending<TorrentDescription> { it.seeds.coerceAtLeast(0) }
                .thenByDescending { qualityRank(it.title) }
        ).take(30)

        // Do not clear other in-flight result IDs: a second search in another
        // title sheet must not invalidate the first sheet's selected quality.
        val selectionTime = System.currentTimeMillis()
        selected.entries.removeIf { selectionTime - it.value.createdAtEpochMs > SELECTED_RELEASE_TTL_MS }
        val options = matched.map { torrent ->
            val id = UUID.randomUUID().toString()
            selected[id] = SelectedRelease(torrent, selectionTime)
            OfflineReleaseOption(
                id = "discovered:$id",
                quality = qualityLabel(torrent.title),
                sizeBytes = torrent.size.coerceAtLeast(0L),
                sourceType = "magnet"
            )
        }

        val diagnostic = if (options.isNotEmpty()) null else {
            val providerNames = providerResults.map { it.providerName }.distinct()
            val failures = (providerErrors.map { it.providerName to it.message } +
                resolution?.failed.orEmpty().map { it.providerName to it.message })
                .distinctBy { it.first }
                .take(3)
                .joinToString("; ") { (name, reason) ->
                    "$name: ${reason?.take(100)?.ifBlank { "request failed" } ?: "request failed"}"
                }
            when {
                providerResults.isEmpty() && providerSearchTimedOut ->
                    "Download search timed out before any provider returned. Check your connection and try again."
                providerResults.isEmpty() ->
                    "No search providers returned a response for this title type."
                successfulProviders.isEmpty() ->
                    "The search providers could not be reached. Check your connection and try again." +
                        if (failures.isNotBlank()) " $failures" else ""
                found.isEmpty() ->
                    "Reachable providers returned no releases. Other providers were unavailable or timed out." +
                        if (failures.isNotBlank()) " $failures" else ""
                withMagnet.isEmpty() ->
                    "Found ${found.size} possible results, but none supplied a usable torrent link." +
                        if (failures.isNotBlank()) " $failures" else ""
                matched.isEmpty() ->
                    "Found ${withMagnet.size} releases, but their titles did not match this selection" +
                        (if (mediaType == "tv" && season != null) " and selected season." else ".") +
                        (if (failures.isNotBlank()) " $failures" else "")
                else ->
                    "No matching releases were found from ${providerNames.joinToString()}."
            }
        }

        OfflineReleaseSearchResult(
            releases = options,
            message = diagnostic,
            providersChecked = providerResults.size,
            providersSucceeded = successfulProviders.size
        )
    }

    fun take(releaseId: String): TorrentDescription {
        require(releaseId.startsWith("discovered:")) { "Choose one of the search results first." }
        val selectedRelease = selected.remove(releaseId.removePrefix("discovered:"))
            ?: throw IllegalStateException("That search result has expired. Search again and choose a release.")
        require(System.currentTimeMillis() - selectedRelease.createdAtEpochMs <= SELECTED_RELEASE_TTL_MS) {
            "That search result has expired. Search again and choose a release."
        }
        return selectedRelease.torrent
    }

    private suspend fun lookupImdbId(mediaType: String, tmdbId: Int): String? {
        val key = "$mediaType:$tmdbId"
        imdbIdCache[key]?.let { return it }
        if (BuildConfig.TMDB_API_KEY.isBlank()) return null
        return runCatching {
            withTimeout(6_000) {
                val response = http.get("https://api.themoviedb.org/3/$mediaType/$tmdbId/external_ids") {
                    parameter("api_key", BuildConfig.TMDB_API_KEY)
                }
                if (response.status.value !in 200..299) return@withTimeout null
                JSONObject(response.bodyAsText()).optString("imdb_id")
                    .takeIf { it.matches(Regex("tt\\d+")) }
            }
        }.getOrNull()?.also { imdbIdCache[key] = it }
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

    fun close() {
        search.dispose()
        http.close()
    }

    private companion object {
        const val SELECTED_RELEASE_TTL_MS = 15 * 60 * 1000L
    }
}
