package com.vividcinema.app.data.library

import android.content.Context
import com.vividcinema.app.domain.model.MediaTitle
import org.json.JSONArray
import org.json.JSONObject

class LibraryStore(context: Context) {
    private val prefs = context.getSharedPreferences("vivid_native_library", Context.MODE_PRIVATE)
    @Synchronized fun all(): List<MediaTitle> {
        val array = runCatching { JSONArray(prefs.getString("saved", "[]")) }.getOrNull() ?: JSONArray()
        return (0 until array.length()).mapNotNull { i ->
            runCatching {
                val o = array.getJSONObject(i)
                MediaTitle(o.getInt("id"), o.getString("type"), o.getString("title"), o.optString("overview"),
                    o.optString("poster").takeIf { it.isNotBlank() }, o.optString("backdrop").takeIf { it.isNotBlank() },
                    o.optString("date"), o.optDouble("rating"), runCatching { o.getJSONArray("genres").let { a -> (0 until a.length()).map { a.optInt(it) } } }.getOrDefault(emptyList()), o.optString("language"))
            }.getOrNull()
        }
    }
    @Synchronized fun contains(item: MediaTitle) = all().any { it.id == item.id && it.mediaType == item.mediaType }
    @Synchronized fun toggle(item: MediaTitle): Boolean {
        val current = all().toMutableList()
        val existed = current.removeAll { it.id == item.id && it.mediaType == item.mediaType }
        if (!existed) current.add(0, item)
        val array = JSONArray()
        current.take(250).forEach { saved ->
            array.put(JSONObject().put("id", saved.id).put("type", saved.mediaType).put("title", saved.title)
                .put("overview", saved.overview).put("poster", saved.posterPath ?: "").put("backdrop", saved.backdropPath ?: "")
                .put("date", saved.releaseDate).put("rating", saved.voteAverage).put("genres", org.json.JSONArray(saved.genreIds)).put("language", saved.originalLanguage))
        }
        prefs.edit().putString("saved", array.toString()).apply()
        return !existed
    }
}
