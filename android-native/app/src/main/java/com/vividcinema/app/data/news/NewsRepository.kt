package com.vividcinema.app.data.news

import com.vividcinema.app.core.network.VividHttpClient
import com.vividcinema.app.domain.model.NewsStory
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException

class NewsRepository {
    fun latest(): List<NewsStory> {
        val request = Request.Builder().url("https://vivid-cinema.pages.dev/data/news-feed.json")
            .header("Accept", "application/json").build()
        VividHttpClient.client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("Vivid News is temporarily unavailable.")
            val root = JSONObject(response.body?.string() ?: "{}")
            val articles = root.optJSONArray("articles") ?: return emptyList()
            return (0 until articles.length()).mapNotNull { index ->
                val item = articles.optJSONObject(index) ?: return@mapNotNull null
                val url = item.optString("sourceUrl")
                if (!url.startsWith("https://")) return@mapNotNull null
                NewsStory(item.optString("id"), item.optString("headline"), item.optString("publisher"),
                    url, item.optString("publishedAt"), item.optString("category"),
                    item.optString("summary"), item.optString("imageFallbackUrl").takeIf { it.startsWith("https://") })
            }
        }
    }
}
