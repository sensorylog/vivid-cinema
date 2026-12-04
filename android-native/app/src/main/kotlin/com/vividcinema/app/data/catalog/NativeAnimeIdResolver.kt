package com.vividcinema.app.data.catalog

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

internal data class NativeAnimeIds(val aniListId: String = "", val malId: String = "")

internal object NativeAnimeIdResolver {
    private val cache = ConcurrentHashMap<String, NativeAnimeIds>()

    suspend fun resolve(title: String): NativeAnimeIds = withContext(Dispatchers.IO) {
        val clean = title.trim()
        if (clean.isBlank()) return@withContext NativeAnimeIds()
        cache[normalize(clean)]?.let { return@withContext it }

        val aniList = runCatching { findAniList(clean) }.getOrNull()
        val malFallback = if (aniList?.malId.isNullOrBlank()) {
            runCatching { findJikan(clean) }.getOrNull()
        } else null
        NativeAnimeIds(
            aniListId = aniList?.aniListId.orEmpty(),
            malId = aniList?.malId?.takeIf { it.isNotBlank() } ?: malFallback.orEmpty()
        ).also { cache[normalize(clean)] = it }
    }

    internal fun normalize(value: String): String = value
        .lowercase()
        .replace(Regex("[^a-z0-9]+"), " ")
        .replace(Regex("\\b(season|part|cour|tv)\\s+[0-9ivx]+\\b"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()

    private fun score(query: String, candidates: List<String>): Double {
        val normalizedQuery = normalize(query)
        if (normalizedQuery.isBlank()) return 0.0
        return candidates.mapNotNull { candidate ->
            val normalized = normalize(candidate)
            when {
                normalized.isBlank() -> null
                normalized == normalizedQuery -> 1.0
                normalized.startsWith("$normalizedQuery ") || normalizedQuery.startsWith("$normalized ") -> 0.88
                else -> {
                    val queryWords = normalizedQuery.split(" ").toSet()
                    val candidateWords = normalized.split(" ").toSet()
                    val union = (queryWords + candidateWords).size
                    if (union == 0) 0.0 else queryWords.intersect(candidateWords).size.toDouble() / union
                }
            }
        }.maxOrNull() ?: 0.0
    }

    private fun findAniList(title: String): NativeAnimeIds? {
        val body = JSONObject()
            .put("query", "query(\$search:String!){Media(search:\$search,type:ANIME){id idMal synonyms title{romaji english native}}}")
            .put("variables", JSONObject().put("search", title))
        val root = requestJson(URL("https://graphql.anilist.co"), "POST", body.toString())
        val media = root?.optJSONObject("data")?.optJSONObject("Media") ?: return null
        val titles = mutableListOf<String>()
        val titleData = media.optJSONObject("title")
        listOf("english", "romaji", "native").forEach { key ->
            titleData?.optString(key)?.takeIf { it.isNotBlank() }?.let(titles::add)
        }
        val synonyms = media.optJSONArray("synonyms")
        if (synonyms != null) for (index in 0 until synonyms.length()) {
            synonyms.optString(index).takeIf { it.isNotBlank() }?.let(titles::add)
        }
        if (score(title, titles) < 0.72) return null
        val aniId = media.optLong("id", 0L).takeIf { it > 0 }?.toString() ?: return null
        val malId = media.optLong("idMal", 0L).takeIf { it > 0 }?.toString().orEmpty()
        return NativeAnimeIds(aniId, malId)
    }

    private fun findJikan(title: String): String? {
        val encoded = URLEncoder.encode(title, Charsets.UTF_8.name())
        val root = requestJson(URL("https://api.jikan.moe/v4/anime?q=$encoded&limit=10&sfw=true"), "GET", null)
        val results = root?.optJSONArray("data") ?: return null
        var bestId = ""
        var bestScore = 0.0
        for (index in 0 until results.length()) {
            val item = results.optJSONObject(index) ?: continue
            val candidates = mutableListOf<String>()
            listOf("title", "title_english", "title_japanese").forEach { key ->
                item.optString(key).takeIf { it.isNotBlank() }?.let(candidates::add)
            }
            val alternate = item.optJSONArray("titles")
            if (alternate != null) for (i in 0 until alternate.length()) {
                alternate.optJSONObject(i)?.optString("title")?.takeIf { it.isNotBlank() }?.let(candidates::add)
            }
            val candidateScore = score(title, candidates)
            if (candidateScore > bestScore) {
                bestScore = candidateScore
                bestId = item.optLong("mal_id", 0L).takeIf { it > 0 }?.toString().orEmpty()
            }
        }
        return bestId.takeIf { it.isNotBlank() && bestScore >= 0.72 }
    }

    private fun requestJson(url: URL, method: String, body: String?): JSONObject? {
        val connection = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 6_500
            readTimeout = 6_500
            setRequestProperty("Accept", "application/json")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        return try {
            if (body != null) connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            if (code !in 200..299) null
            else connection.inputStream.bufferedReader(Charsets.UTF_8).use { JSONObject(it.readText()) }
        } finally {
            connection.disconnect()
        }
    }
}
