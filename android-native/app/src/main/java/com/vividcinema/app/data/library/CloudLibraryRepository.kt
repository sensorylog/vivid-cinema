package com.vividcinema.app.data.library

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.vividcinema.app.domain.model.MediaTitle
import kotlinx.coroutines.tasks.await
import java.io.IOException

/**
 * Cloud-backed profile favourites. Firestore security rules require a current
 * Firebase custom-token profile session; this repository never writes against
 * an account-only or guest session.
 */
class CloudLibraryRepository(private val auth: FirebaseAuth) {
    private val firestore = FirebaseFirestore.getInstance(auth.app)

    private fun favorites(profileId: String) =
        firestore.collection("users").document(auth.currentUser?.uid
            ?: throw IOException("Sign in to sync your Vivid library."))
            .collection("profiles").document(profileId)
            .collection("favorites")

    private suspend fun requireActiveProfile(profileId: String) {
        val claims = auth.currentUser?.getIdToken(false)?.await()?.claims
            ?: throw IOException("Sign in to sync your Vivid library.")
        if (claims["profileId"] != profileId) {
            throw IOException("Unlock this profile before syncing its library.")
        }
    }

    suspend fun load(profileId: String): List<MediaTitle> {
        requireActiveProfile(profileId)
        val snapshot = favorites(profileId).get().await()
        return snapshot.documents.mapNotNull { document ->
            val id = document.getString("id")?.toIntOrNull() ?: return@mapNotNull null
            val type = document.getString("media_type") ?: return@mapNotNull null
            if (type !in setOf("movie", "tv")) return@mapNotNull null
            val genres = (document.get("genre_ids") as? List<*>)?.mapNotNull { (it as? Number)?.toInt() }.orEmpty()
            MediaTitle(
                id = id,
                mediaType = type,
                title = document.getString("title").orEmpty(),
                overview = "",
                posterPath = document.getString("poster_path")?.takeIf { it.isNotBlank() },
                backdropPath = document.getString("backdrop_path")?.takeIf { it.isNotBlank() },
                releaseDate = document.getString("year").orEmpty(),
                voteAverage = 0.0,
                genreIds = genres
            )
        }
    }

    suspend fun save(profileId: String, item: MediaTitle) {
        requireActiveProfile(profileId)
        if (item.mediaType !in setOf("movie", "tv")) throw IOException("This title cannot be saved to the cloud library.")
        val id = item.id.toString()
        val data = mapOf(
            "id" to id,
            "media_type" to item.mediaType,
            "title" to item.title.take(300),
            "year" to item.year.take(10),
            "poster_path" to (item.posterPath ?: ""),
            "backdrop_path" to (item.backdropPath ?: ""),
            "genre_ids" to item.genreIds.take(20),
            "updatedAt" to System.currentTimeMillis()
        )
        favorites(profileId).document(item.mediaType + ":" + id).set(data, SetOptions.merge()).await()
    }

    suspend fun remove(profileId: String, item: MediaTitle) {
        requireActiveProfile(profileId)
        favorites(profileId).document(item.mediaType + ":" + item.id).delete().await()
    }
}
