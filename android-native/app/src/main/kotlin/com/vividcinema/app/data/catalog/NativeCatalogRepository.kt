package com.vividcinema.app.data.catalog

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import com.vividcinema.app.data.profile.NativeProfile
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

data class CinemaTitle(
    val id: Long, val mediaType: String, val title: String, val overview: String,
    val posterPath: String, val backdropPath: String, val releaseDate: String,
    val rating: Double, val adult: Boolean, val genreIds: List<Int>, val isAnime: Boolean = false,
    val popularity: Double = 0.0
) {
    val year: String get() = releaseDate.take(4)
    val posterUrl: String get() = posterPath.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w342" + it }.orEmpty()
    val backdropUrl: String get() = backdropPath.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w780" + it }.orEmpty()
}
data class CatalogPage(val titles: List<CinemaTitle>, val page: Int, val totalPages: Int)
data class CinemaEpisode(
    val id: Long,
    val episodeNumber: Int,
    val name: String,
    val overview: String,
    val stillPath: String,
    val airDate: String,
    val runtimeMinutes: Int?
) {
    val stillUrl: String get() = stillPath.takeIf { it.startsWith("/") }
        ?.let { "https://image.tmdb.org/t/p/w300" + it }.orEmpty()
}
data class CinemaDetails(
    val title: CinemaTitle,
    val tagline: String,
    val genres: List<String>,
    val runtimeMinutes: Int?,
    val status: String,
    val seasons: List<Int>,
    val episodeCounts: Map<Int, Int>,
    val cast: List<String>,
    val creators: List<String>
)

class NativeCatalogRepository(private val apiKey: String, private val language: String = "en-US") {
    private val certificationSemaphore = Semaphore(4)
    private val certificationCache = ConcurrentHashMap<String, Pair<Boolean, Long>>()
    suspend fun trending(page: Int = 1) = get("trending/all/week", mapOf("page" to page.toString(), "include_adult" to "false"))
    suspend fun popularMovies(page: Int = 1) = get("movie/popular", mapOf("page" to page.toString(), "include_adult" to "false"))
    suspend fun popularTv(page: Int = 1) = get("tv/popular", mapOf("page" to page.toString(), "include_adult" to "false"))
    suspend fun anime(
        page: Int = 1,
        mediaType: String = "all",
        year: String = "",
        sort: String = "popularity.desc",
        minimumRating: String = ""
    ): CatalogPage = coroutineScope {
        require(mediaType in setOf("all", "tv", "movie")) { "Choose a valid anime catalogue type." }
        val tvParams = mutableMapOf(
            "page" to page.toString(), "with_genres" to "16", "with_original_language" to "ja",
            "sort_by" to when (sort) { "newest" -> "first_air_date.desc"; "oldest" -> "first_air_date.asc"; "top-rated" -> "vote_average.desc"; else -> "popularity.desc" },
            "include_adult" to "false"
        )
        val movieParams = mutableMapOf(
            "page" to page.toString(), "with_genres" to "16", "with_original_language" to "ja",
            "sort_by" to when (sort) { "newest" -> "primary_release_date.desc"; "oldest" -> "primary_release_date.asc"; "top-rated" -> "vote_average.desc"; else -> "popularity.desc" },
            "include_adult" to "false"
        )
        if (year.matches(Regex("^\\d{4}$"))) {
            tvParams["first_air_date_year"] = year
            movieParams["primary_release_year"] = year
        }
        minimumRating.toDoubleOrNull()?.takeIf { it in 0.0..10.0 }?.let {
            tvParams["vote_average.gte"] = it.toString()
            movieParams["vote_average.gte"] = it.toString()
        }
        val tvTask = if (mediaType != "movie") async { get("discover/tv", tvParams) } else null
        val movieTask = if (mediaType != "tv") async { get("discover/movie", movieParams) } else null
        val tv = tvTask?.await()
        val movies = movieTask?.await()
        val merged = (tv?.titles.orEmpty() + movies?.titles.orEmpty()).distinctBy { it.mediaType + ":" + it.id }
        CatalogPage(
            titles = when (sort) {
                "newest" -> merged.sortedByDescending { it.releaseDate }
                "oldest" -> merged.sortedBy { it.releaseDate }
                "top-rated" -> merged.sortedByDescending { it.rating }
                else -> merged.sortedByDescending { it.popularity }
            },
            page = page,
            totalPages = maxOf(tv?.totalPages ?: 1, movies?.totalPages ?: 1)
        )
    }
    suspend fun details(title: CinemaTitle): CinemaDetails = withContext(Dispatchers.IO) {
        val kind = if (title.mediaType == "movie") "movie" else "tv"
        val root = getJson("$kind/${title.id}")
        val genresJson = root.optJSONArray("genres")
        val genres = buildList { if (genresJson != null) for (i in 0 until genresJson.length()) genresJson.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() }?.let(::add) }
        val seasonsJson = root.optJSONArray("seasons")
        val seasons = buildList { if (seasonsJson != null) for (i in 0 until seasonsJson.length()) { val season = seasonsJson.optJSONObject(i) ?: continue; val number = season.optInt("season_number", -1); if (number > 0) add(number) } }
        val episodeCounts = buildMap { if (seasonsJson != null) for (i in 0 until seasonsJson.length()) { val season = seasonsJson.optJSONObject(i) ?: continue; val number = season.optInt("season_number", -1); if (number > 0) put(number, season.optInt("episode_count")) } }
        val credits = runCatching { getJson("$kind/${title.id}/credits") }.getOrNull()
        val castJson = credits?.optJSONArray("cast")
        val cast = buildList { if (castJson != null) for (i in 0 until minOf(8, castJson.length())) castJson.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() }?.let(::add) }
        val crewJson = credits?.optJSONArray("crew")
        val creators = buildList {
            if (crewJson != null) for (i in 0 until crewJson.length()) {
                val crew = crewJson.optJSONObject(i) ?: continue
                if (crew.optString("job") in listOf("Director", "Executive Producer", "Creator")) crew.optString("name").takeIf { it.isNotBlank() }?.let(::add)
            }
            val createdBy = root.optJSONArray("created_by")
            if (createdBy != null) for (i in 0 until createdBy.length()) createdBy.optJSONObject(i)?.optString("name")?.takeIf { it.isNotBlank() }?.let(::add)
        }.distinct().take(5)
        val episodeRuntime = root.optJSONArray("episode_run_time")?.optInt(0, 0) ?: 0
        val runtime = root.optInt("runtime").takeIf { it > 0 } ?: episodeRuntime.takeIf { it > 0 }
        CinemaDetails(title, root.optString("tagline"), genres, runtime, root.optString("status"), seasons, episodeCounts,
            cast, creators)
    }
    suspend fun seasonEpisodes(title: CinemaTitle, seasonNumber: Int): List<CinemaEpisode> = withContext(Dispatchers.IO) {
        require(title.mediaType == "tv") { "Episodes are only available for TV series." }
        require(seasonNumber >= 0) { "Choose a valid season." }
        val root = getJson("tv/${title.id}/season/$seasonNumber")
        val items = root.optJSONArray("episodes")
        buildList {
            if (items != null) for (index in 0 until items.length()) {
                val item = items.optJSONObject(index) ?: continue
                val number = item.optInt("episode_number", 0)
                if (number <= 0) continue
                add(CinemaEpisode(
                    id = item.optLong("id"),
                    episodeNumber = number,
                    name = item.optString("name").ifBlank { "Episode $number" },
                    overview = item.optString("overview"),
                    stillPath = item.optString("still_path"),
                    airDate = item.optString("air_date"),
                    runtimeMinutes = item.optInt("runtime").takeIf { it > 0 }
                ))
            }
        }.sortedBy { it.episodeNumber }
    }

    suspend fun discover(
        mediaType: String,
        page: Int = 1,
        filters: Map<String, String> = emptyMap()
    ): CatalogPage {
        val kind = if (mediaType == "tv") "tv" else "movie"
        val params = mutableMapOf("page" to page.toString(), "include_adult" to "false")
        filters.filterValues { it.isNotBlank() }.forEach { (key, value) ->
            if (key.matches(Regex("[a-zA-Z0-9_.]+")) && value.length <= 120) params[key] = value
        }
        params["sort_by"]?.let { sort ->
            params["sort_by"] = if (kind == "tv") {
                sort.replace("primary_release_date", "first_air_date")
            } else {
                sort.replace("first_air_date", "primary_release_date")
            }
        }
        return get("discover/$kind", params)
    }

    suspend fun search(query: String, page: Int = 1): CatalogPage {
        require(query.trim().length >= 2) { "Enter at least two characters to search." }
        return get("search/multi", mapOf("query" to query.trim(), "page" to page.toString(), "include_adult" to "false"))
    }
    suspend fun filterForProfile(titles: List<CinemaTitle>, profile: NativeProfile): List<CinemaTitle> {
        if (!profile.isKids) return titles
        val basic = titles.filter { title ->
            !title.adult &&
                title.genreIds.none(profile.blockedGenreIds::contains) &&
                (title.mediaType + ":" + title.id) !in profile.blockedTitles &&
                title.id.toString() !in profile.blockedTitles
        }
        return coroutineScope {
            val allowed = basic.map { title ->
                async { certificationSemaphore.withPermit { hasAllowedCertification(title, profile) } }
            }.awaitAll()
            basic.zip(allowed).filter { it.second }.map { it.first }
        }
    }

    private suspend fun hasAllowedCertification(title: CinemaTitle, profile: NativeProfile): Boolean {
        val cacheKey = listOf(title.mediaType, title.id, profile.movieRatingLimit, profile.tvRatingLimit, profile.allowUnrated).joinToString(":")
        val now = System.currentTimeMillis()
        certificationCache[cacheKey]?.let { cached -> if (cached.second > now) return cached.first }
        val allowedForProfile = try {
            val path = if (title.mediaType == "movie") "movie/" + title.id + "/release_dates"
                else "tv/" + title.id + "/content_ratings"
            val json = getJson(path)
            val results = json.optJSONArray("results")
            if (results == null) profile.allowUnrated else {
                var rating = ""
                for (index in 0 until results.length()) {
                    val item = results.optJSONObject(index) ?: continue
                    if (item.optString("iso_3166_1") != "US") continue
                    if (title.mediaType == "movie") {
                        val releases = item.optJSONArray("release_dates") ?: continue
                        for (releaseIndex in 0 until releases.length()) {
                            val candidate = releases.optJSONObject(releaseIndex)?.optString("certification").orEmpty()
                            if (candidate.isNotBlank()) { rating = candidate; break }
                        }
                    } else {
                        rating = item.optString("rating")
                    }
                    if (rating.isNotBlank()) break
                }
                if (rating.isBlank()) profile.allowUnrated else {
                    val limit = if (title.mediaType == "movie") MOVIE_RATINGS[profile.movieRatingLimit] else TV_RATINGS[profile.tvRatingLimit]
                    val actual = if (title.mediaType == "movie") MOVIE_RATINGS[rating] else TV_RATINGS[rating]
                    actual != null && limit != null && actual <= limit
                }
            }
        } catch (_: Exception) {
            // Kids content fails closed when the certification service cannot be checked.
            false
        }
        certificationCache[cacheKey] = allowedForProfile to (now + CERTIFICATION_CACHE_TTL_MS)
        return allowedForProfile
    }

    private suspend fun getJson(path: String): JSONObject = withContext(Dispatchers.IO) {
        val query = "api_key=" + URLEncoder.encode(apiKey, Charsets.UTF_8.name()) +
            "&language=" + URLEncoder.encode(language, Charsets.UTF_8.name())
        val connection = (URL("$BASE_URL/$path?$query").openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000; readTimeout = 10_000; setRequestProperty("Accept", "application/json")
        }
        try {
            val status = connection.responseCode
            if (status !in 200..299) error("Content-rating lookup failed.")
            JSONObject(connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
        } finally { connection.disconnect() }
    }

    private suspend fun get(path: String, params: Map<String, String>): CatalogPage = withContext(Dispatchers.IO) {
        require(apiKey.isNotBlank()) { "The Vivid catalogue API key is not configured." }
        val query = (params + mapOf("api_key" to apiKey, "language" to language)).entries.joinToString("&") { (key, value) ->
            URLEncoder.encode(key, Charsets.UTF_8.name()) + "=" + URLEncoder.encode(value, Charsets.UTF_8.name())
        }
        val connection = (URL("$BASE_URL/$path?$query").openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000; readTimeout = 15_000; setRequestProperty("Accept", "application/json")
        }
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) throw IllegalStateException(when (status) {
                401 -> "Vivid catalogue credentials were rejected."
                429 -> "The catalogue is busy. Please wait a moment and retry."
                else -> "Vivid catalogue is temporarily unavailable ($status)."
            })
            val json = JSONObject(body)
            val results = json.optJSONArray("results")
            val titles = buildList {
                if (results != null) for (index in 0 until results.length()) {
                    val item = results.optJSONObject(index) ?: continue
                    val mediaType = when (item.optString("media_type")) {
                        "movie" -> "movie"; "tv" -> "tv"
                        else -> if (path.startsWith("movie/")) "movie" else if (path.startsWith("tv/") || path.startsWith("discover/tv")) "tv" else continue
                    }
                    val id = item.optLong("id")
                    if (id <= 0 || item.optBoolean("adult", false)) continue
                    val title = item.optString(if (mediaType == "movie") "title" else "name").trim()
                    if (title.isBlank()) continue
                    val genres = item.optJSONArray("genre_ids")
                    val genreIds = buildList { if (genres != null) for (g in 0 until genres.length()) add(genres.optInt(g)) }
                    val language = item.optString("original_language").lowercase()
                    val origins = item.optJSONArray("origin_country")
                    val originIsJapan = origins != null && (0 until origins.length()).any { origins.optString(it).equals("JP", true) }
                    val productionCountries = item.optJSONArray("production_countries")
                    val productionIsJapan = productionCountries != null && (0 until productionCountries.length()).any {
                        productionCountries.optJSONObject(it)?.optString("iso_3166_1").equals("JP", true)
                    }
                    val isAnime = genreIds.contains(16) && (language == "ja" || originIsJapan || productionIsJapan)
                    add(CinemaTitle(id, mediaType, title, item.optString("overview"), item.optString("poster_path"),
                        item.optString("backdrop_path"), item.optString(if (mediaType == "movie") "release_date" else "first_air_date"),
                        item.optDouble("vote_average", 0.0), item.optBoolean("adult", false),
                        genreIds, isAnime, item.optDouble("popularity", 0.0)))
                }
            }
            CatalogPage(titles, json.optInt("page", 1), json.optInt("total_pages", 1))
        } finally { connection.disconnect() }
    }
    private companion object {
        val MOVIE_RATINGS = mapOf("G" to 1, "PG" to 2, "PG-13" to 3, "R" to 4, "NC-17" to 5)
        val TV_RATINGS = mapOf("TV-Y" to 1, "TV-Y7" to 2, "TV-G" to 3, "TV-PG" to 4, "TV-14" to 5, "TV-MA" to 6)
        const val CERTIFICATION_CACHE_TTL_MS = 6 * 60 * 60 * 1000L
        const val BASE_URL = "https://api.themoviedb.org/3"
        const val IMAGE_BASE = "https://image.tmdb.org/t/p/"
    }
}
