package com.vividcinema.app.data.library

import android.content.Context
import com.vividcinema.app.domain.model.MediaTitle
import org.json.JSONArray
import org.json.JSONObject

class LibraryStore(context: Context) {
    private val prefs = context.getSharedPreferences("vivid_native_library", Context.MODE_PRIVATE)

    fun activeProfileId(): String = prefs.getString("active_profile_id", DEFAULT_PROFILE_ID)
        ?.takeIf { it.isNotBlank() } ?: DEFAULT_PROFILE_ID

    @Synchronized
    fun setActiveProfileId(profileId: String) {
        prefs.edit().putString("active_profile_id", profileId.takeIf { it.isNotBlank() } ?: DEFAULT_PROFILE_ID).apply()
    }

    @Synchronized
    fun all(profileId: String = activeProfileId()): List<MediaTitle> {
        val key = libraryKey(profileId)
        val stored = if (prefs.contains(key)) prefs.getString(key, "[]") else {
            // Preserve libraries saved by the first native build before profile-aware storage existed.
            if (profileId == DEFAULT_PROFILE_ID) prefs.getString(LEGACY_LIBRARY_KEY, "[]") else "[]"
        }
        val array = runCatching { JSONArray(stored) }.getOrNull() ?: JSONArray()
        return (0 until array.length()).mapNotNull { i ->
            runCatching {
                val o = array.getJSONObject(i)
                MediaTitle(o.getInt("id"), o.getString("type"), o.getString("title"), o.optString("overview"),
                    o.optString("poster").takeIf { it.isNotBlank() }, o.optString("backdrop").takeIf { it.isNotBlank() },
                    o.optString("date"), o.optDouble("rating"), runCatching { o.getJSONArray("genres").let { a -> (0 until a.length()).map { a.optInt(it) } } }.getOrDefault(emptyList()), o.optString("language"))
            }.getOrNull()
        }
    }

    @Synchronized
    fun contains(item: MediaTitle, profileId: String = activeProfileId()) =
        all(profileId).any { it.id == item.id && it.mediaType == item.mediaType }

    @Synchronized
    fun toggle(item: MediaTitle, profileId: String = activeProfileId()): Boolean {
        val current = all(profileId).toMutableList()
        val existed = current.removeAll { it.id == item.id && it.mediaType == item.mediaType }
        if (!existed) current.add(0, item)
        val array = JSONArray()
        current.take(MAX_SAVED_ITEMS).forEach { saved ->
            array.put(JSONObject().put("id", saved.id).put("type", saved.mediaType).put("title", saved.title)
                .put("overview", saved.overview).put("poster", saved.posterPath ?: "").put("backdrop", saved.backdropPath ?: "")
                .put("date", saved.releaseDate).put("rating", saved.voteAverage).put("genres", JSONArray(saved.genreIds)).put("language", saved.originalLanguage))
        }
        prefs.edit().putString(libraryKey(profileId), array.toString()).apply()
        return !existed
    }

    private fun libraryKey(profileId: String) = "saved_" + (profileId.takeIf { it.isNotBlank() } ?: DEFAULT_PROFILE_ID)

    private companion object {
        const val DEFAULT_PROFILE_ID = "default"
        const val LEGACY_LIBRARY_KEY = "saved"
        const val MAX_SAVED_ITEMS = 250
    }
}
