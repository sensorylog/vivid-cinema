package com.vividcinema.app.data.library

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import kotlinx.coroutines.tasks.await
import com.vividcinema.app.data.catalog.CinemaTitle

data class LibraryEntry(
    val id: String, val mediaType: String, val title: String, val year: String,
    val posterPath: String, val backdropPath: String, val genreIds: List<Int>, val updatedAt: Long
)
class NativeLibraryRepository(private val auth: FirebaseAuth, private val firestore: FirebaseFirestore) {
    suspend fun favorites(profileId: String): List<LibraryEntry> = list("favorites", profileId)
    suspend fun watchLater(profileId: String): List<LibraryEntry> = list("watchLater", profileId)
    suspend fun history(profileId: String): List<LibraryEntry> = list("history", profileId)
    suspend fun addFavorite(profileId: String, title: CinemaTitle) = save("favorites", profileId, title)
    suspend fun removeFavorite(profileId: String, title: CinemaTitle) = remove("favorites", profileId, title)
    suspend fun addToWatchLater(profileId: String, title: CinemaTitle) = save("watchLater", profileId, title)
    suspend fun addToHistory(profileId: String, title: CinemaTitle) = save("history", profileId, title)
    suspend fun removeFromWatchLater(profileId: String, title: CinemaTitle) = remove("watchLater", profileId, title)

    private suspend fun list(collection: String, profileId: String): List<LibraryEntry> {
        val snapshot = profileCollection(requireUid(), profileId, collection)
            .orderBy("updatedAt", Query.Direction.DESCENDING).limit(100).get().await()
        return snapshot.documents.mapNotNull { doc ->
            val data = doc.data ?: return@mapNotNull null
            LibraryEntry(doc.id, data["media_type"] as? String ?: return@mapNotNull null,
                data["title"] as? String ?: "", data["year"] as? String ?: "",
                data["poster_path"] as? String ?: "", data["backdrop_path"] as? String ?: "",
                (data["genre_ids"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() }.orEmpty(),
                (data["updatedAt"] as? Number)?.toLong() ?: 0L)
        }
    }
    private suspend fun save(collection: String, profileId: String, title: CinemaTitle) {
        val data = hashMapOf<String, Any>(
            "id" to title.id.toString(), "media_type" to title.mediaType, "title" to title.title.take(300),
            "year" to title.year.take(10), "poster_path" to title.posterPath.take(500),
            "backdrop_path" to title.backdropPath.take(500),
            "genre_ids" to title.genreIds.filter { it in ALLOWED_GENRES }.take(20),
            "adult" to title.adult, "updatedAt" to System.currentTimeMillis())
        profileCollection(requireUid(), profileId, collection).document("${title.mediaType}:${title.id}").set(data).await()
    }
    private suspend fun remove(collection: String, profileId: String, title: CinemaTitle) {
        profileCollection(requireUid(), profileId, collection).document("${title.mediaType}:${title.id}").delete().await()
    }
    private fun profileCollection(uid: String, profileId: String, collection: String) =
        firestore.collection("users").document(uid).collection("profiles").document(profileId).collection(collection)
    private fun requireUid() = auth.currentUser?.uid ?: throw IllegalStateException("Sign in to use your Vivid library.")
    private companion object {
        val ALLOWED_GENRES = setOf(12,14,16,18,27,28,35,36,37,53,80,99,878,9648,10402,10749,10751,10752,10770,10759,10762,10763,10764,10765,10766,10767,10768)
    }
}
