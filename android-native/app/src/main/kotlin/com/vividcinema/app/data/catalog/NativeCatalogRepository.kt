package com.vividcinema.app.data.catalog

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class CinemaTitle(
    val id: Long, val mediaType: String, val title: String, val overview: String,
    val posterPath: String, val backdropPath: String, val releaseDate: String,
    val rating: Double, val adult: Boolean, val genreIds: List<Int>
) {
    val year: String get() = releaseDate.take(4)
    val posterUrl: String get() = posterPath.takeIf { it.startsWith("/") }?.let { IMAGE_BASE + "w342" + it }.orEmpty()
    val backdropUrl: String get() = backdropPath.takeIf { it.startsWith("/") }?.let { IMAGE_BASE + "w780" + it }.orEmpty()
}
data class CatalogPage(val titles: List<CinemaTitle>, val page: Int, val totalPages: Int)

class NativeCatalogRepository(private val apiKey: String, private val language: String = "en-US") {
    suspend fun trending(page: Int = 1) = get("trending/all/week", mapOf("page" to page.toString(), "include_adult" to "false"))
    suspend fun popularMovies(page: Int = 1) = get("movie/popular", mapOf("page" to page.toString(), "include_adult" to "false"))
    suspend fun popularTv(page: Int = 1) = get("tv/popular", mapOf("page" to page.toString(), "include_adult" to "false"))
    suspend fun search(query: String, page: Int = 1): CatalogPage {
        require(query.trim().length >= 2) { "Enter at least two characters to search." }
        return get("search/multi", mapOf("query" to query.trim(), "page" to page.toString(), "include_adult" to "false"))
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
                        else -> if (path.startsWith("movie/")) "movie" else if (path.startsWith("tv/")) "tv" else continue
                    }
                    val id = item.optLong("id")
                    if (id <= 0 || item.optBoolean("adult", false)) continue
                    val title = item.optString(if (mediaType == "movie") "title" else "name").trim()
                    if (title.isBlank()) continue
                    val genres = item.optJSONArray("genre_ids")
                    add(CinemaTitle(id, mediaType, title, item.optString("overview"), item.optString("poster_path"),
                        item.optString("backdrop_path"), item.optString(if (mediaType == "movie") "release_date" else "first_air_date"),
                        item.optDouble("vote_average", 0.0), item.optBoolean("adult", false),
                        buildList { if (genres != null) for (g in 0 until genres.length()) add(genres.optInt(g)) }))
                }
            }
            CatalogPage(titles, json.optInt("page", 1), json.optInt("total_pages", 1))
        } finally { connection.disconnect() }
    }
    private companion object {
        const val BASE_URL = "https://api.themoviedb.org/3"
        const val IMAGE_BASE = "https://image.tmdb.org/t/p/"
    }
}
