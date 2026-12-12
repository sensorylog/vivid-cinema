package com.vividcinema.app.data.catalog

import com.vividcinema.app.core.config.VividAppConfig
import com.vividcinema.app.core.network.VividHttpClient
import com.vividcinema.app.domain.model.MediaTitle
import okhttp3.HttpUrl
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException

class TmdbRepository {
    private val client = VividHttpClient.client
    private fun request(path: String, params: Map<String, String> = emptyMap()): JSONObject {
        val url = HttpUrl.Builder().scheme("https").host("api.themoviedb.org").addPathSegments("3/" + path)
            .addQueryParameter("api_key", VividAppConfig.TMDB_API_KEY).addQueryParameter("language", "en-US")
            .apply { params.forEach { (key, value) -> addQueryParameter(key, value) } }.build()
        val req = Request.Builder().url(url).header("Accept", "application/json").build()
        client.newCall(req).execute().use { response ->
            if (!response.isSuccessful) throw IOException("Catalogue request failed (" + response.code + ").")
            return JSONObject(response.body?.string() ?: "{}")
        }
    }
    private fun list(path: String, params: Map<String, String> = emptyMap(), type: String? = null): List<MediaTitle> {
        val results = request(path, params).optJSONArray("results") ?: return emptyList()
        return (0 until results.length()).mapNotNull { index ->
            val item = results.optJSONObject(index) ?: return@mapNotNull null
            val mediaType = item.optString("media_type").ifBlank { type ?: if (item.has("name")) "tv" else "movie" }
            val id = item.optInt("id")
            if (id <= 0 || mediaType !in setOf("movie", "tv")) return@mapNotNull null
            val genres = item.optJSONArray("genre_ids")
            MediaTitle(id, mediaType, item.optString(if (mediaType == "tv") "name" else "title").ifBlank { "Untitled" },
                item.optString("overview"), item.optString("poster_path").takeIf { it.startsWith("/") },
                item.optString("backdrop_path").takeIf { it.startsWith("/") },
                item.optString(if (mediaType == "tv") "first_air_date" else "release_date"),
                item.optDouble("vote_average", 0.0),
                if (genres == null) emptyList() else (0 until genres.length()).map { genres.optInt(it) })
        }
    }
    fun trending() = list("trending/all/day")
    fun popularMovies() = list("movie/popular", type = "movie")
    fun popularTv() = list("tv/popular", type = "tv")
    fun topRated() = list("movie/top_rated", type = "movie")
    fun anime() = list("discover/tv", mapOf("with_genres" to "16", "with_original_language" to "ja", "sort_by" to "popularity.desc"), "tv")
    fun search(query: String) = if (query.isBlank()) emptyList() else list("search/multi", mapOf("query" to query, "include_adult" to "false"))
    fun similar(title: MediaTitle) = list(title.mediaType + "/" + title.id + "/recommendations", type = title.mediaType)
    fun forYou(saved: List<MediaTitle>): List<MediaTitle> {
        val genres = saved.flatMap { it.genreIds }.groupingBy { it }.eachCount()
            .entries.sortedByDescending { it.value }.take(3).map { it.key }
        if (genres.isEmpty()) return trending()
        return list("discover/movie", mapOf("with_genres" to genres.joinToString(","), "sort_by" to "popularity.desc", "vote_count.gte" to "25"), "movie")
    }
}
