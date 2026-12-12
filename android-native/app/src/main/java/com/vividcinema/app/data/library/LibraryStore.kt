package com.vividcinema.app.data.library

import android.content.Context
import com.vividcinema.app.domain.model.MediaTitle
import org.json.JSONArray
import org.json.JSONObject

class LibraryStore(context: Context) {
    private val prefs = context.getSharedPreferences("vivid_native_library", Context.MODE_PRIVATE)

    fun activeProfileId(ownerId: String = GUEST_OWNER_ID): String =
        prefs.getString(activeProfileKey(ownerId), DEFAULT_PROFILE_ID)?.takeIf { it.isNotBlank() } ?: DEFAULT_PROFILE_ID

    @Synchronized
    fun setActiveProfileId(profileId: String, ownerId: String = GUEST_OWNER_ID) {
        prefs.edit().putString(activeProfileKey(ownerId), profileId.takeIf { it.isNotBlank() } ?: DEFAULT_PROFILE_ID).apply()
    }

    @Synchronized
    fun all(ownerId: String = GUEST_OWNER_ID, profileId: String = activeProfileId(ownerId)): List<MediaTitle> {
        val key = libraryKey(ownerId, profileId)
        val stored = if (prefs.contains(key)) prefs.getString(key, "[]") else {
            // Preserve first-build guest data without exposing it to another signed-in account.
            if (ownerId == GUEST_OWNER_ID && profileId == DEFAULT_PROFILE_ID) prefs.getString(LEGACY_LIBRARY_KEY, "[]") else "[]"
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
    fun replace(items: List<MediaTitle>, ownerId: String, profileId: String) {
        val array = JSONArray()
        items.distinctBy { it.mediaType + ":" + it.id }.take(MAX_SAVED_ITEMS).forEach { saved ->
            array.put(JSONObject().put("id", saved.id).put("type", saved.mediaType).put("title", saved.title)
                .put("overview", saved.overview).put("poster", saved.posterPath ?: "").put("backdrop", saved.backdropPath ?: "")
                .put("date", saved.releaseDate).put("rating", saved.voteAverage).put("genres", JSONArray(saved.genreIds)).put("language", saved.originalLanguage))
        }
        prefs.edit().putString(libraryKey(ownerId, profileId), array.toString()).apply()
    }

    @Synchronized
    fun contains(item: MediaTitle, ownerId: String = GUEST_OWNER_ID, profileId: String = activeProfileId(ownerId)) =
        all(ownerId, profileId).any { it.id == item.id && it.mediaType == item.mediaType }

    @Synchronized
    fun toggle(item: MediaTitle, ownerId: String = GUEST_OWNER_ID, profileId: String = activeProfileId(ownerId)): Boolean {
        val current = all(ownerId, profileId).toMutableList()
        val existed = current.removeAll { it.id == item.id && it.mediaType == item.mediaType }
        if (!existed) current.add(0, item)
        val array = JSONArray()
        current.take(MAX_SAVED_ITEMS).forEach { saved ->
            array.put(JSONObject().put("id", saved.id).put("type", saved.mediaType).put("title", saved.title)
                .put("overview", saved.overview).put("poster", saved.posterPath ?: "").put("backdrop", saved.backdropPath ?: "")
                .put("date", saved.releaseDate).put("rating", saved.voteAverage).put("genres", JSONArray(saved.genreIds)).put("language", saved.originalLanguage))
        }
        prefs.edit().putString(libraryKey(ownerId, profileId), array.toString()).apply()
        return !existed
    }

    private fun activeProfileKey(ownerId: String) = "active_profile_id_" + safeKey(ownerId)
    private fun libraryKey(ownerId: String, profileId: String) =
        "saved_" + safeKey(ownerId) + "_" + safeKey(profileId.takeIf { it.isNotBlank() } ?: DEFAULT_PROFILE_ID)
    private fun safeKey(value: String) = value.filter { it.isLetterOrDigit() || it == '_' || it == '-' }.take(128).ifBlank { GUEST_OWNER_ID }

    private companion object {
        const val GUEST_OWNER_ID = "guest"
        const val DEFAULT_PROFILE_ID = "default"
        const val LEGACY_LIBRARY_KEY = "saved"
        const val MAX_SAVED_ITEMS = 250
    }
}
