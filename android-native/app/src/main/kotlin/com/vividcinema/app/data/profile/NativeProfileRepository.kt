package com.vividcinema.app.data.profile

import android.util.Base64
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Source
import com.google.firebase.Timestamp
import com.vividcinema.app.data.auth.FirebaseAuthRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

data class NativeProfile(
    val id: String,
    val name: String,
    val avatarId: String,
    val hasPin: Boolean,
    val isKids: Boolean,
    val isOwner: Boolean,
    val kidsAgeBand: String = "",
    val movieRatingLimit: String = "NC-17",
    val tvRatingLimit: String = "TV-MA",
    val blockedGenreIds: List<Int> = emptyList(),
    val blockedTitles: List<String> = emptyList(),
    val allowUnrated: Boolean = true,
    val kidsSearchEnabled: Boolean = true,
    val kidsAutoplayEnabled: Boolean = true,
    val avatarUrl: String = "",
    val avatarData: String = ""
)

class ProfileApiException(
    message: String,
    val code: String = "profile-request-failed",
    val retryAfterMs: Long = 0
) : Exception(message)

/** Native client for Vivid's existing Cloudflare profile/session protocol. */
class NativeProfileRepository(
    private val authRepository: FirebaseAuthRepository,
    private val sessionStore: ProfileSessionStore,
    private val firestore: FirebaseFirestore,
    private val appCheck: FirebaseAppCheck
) {
    @Volatile var migrationComplete: Boolean = false
        private set

    @Volatile private var cachedProfiles: List<NativeProfile>? = null
    @Volatile private var cachedProfilesAtMs: Long = 0L

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .callTimeout(25, TimeUnit.SECONDS)
        .build()

    suspend fun fetchProfiles(forceRefresh: Boolean = false): List<NativeProfile> {
        val cached = cachedProfiles
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cachedProfilesAtMs < PROFILE_CACHE_TTL_MS) return cached
        try {
            ensureOwnerProfile()
        } catch (_: FirebaseFirestoreException) {
            // The authenticated profile API is authoritative. A transient client
            // Firestore failure must not block loading existing household profiles.
        }
        val result = request("/api/profiles?includeAvatars=1")
        migrationComplete = result.optBoolean("migrationComplete", false)
        val profiles = result.optJSONArray("profiles") ?: JSONArray()
        val parsedProfiles = buildList {
            for (index in 0 until profiles.length()) {
                val item = profiles.optJSONObject(index) ?: continue
                val id = item.optString("id")
                if (!PROFILE_ID.matches(id)) continue
                add(
                    NativeProfile(
                        id = id,
                        name = item.optString("name", "Vivid Profile"),
                        avatarId = item.optString("avatarId", "aurora"),
                        hasPin = item.optBoolean("hasPin"),
                        isKids = item.optBoolean("isKids"),
                        isOwner = item.optBoolean("isOwner"),
                        kidsAgeBand = item.optString("kidsAgeBand"),
                        movieRatingLimit = item.optString("movieRatingLimit", "NC-17"),
                        tvRatingLimit = item.optString("tvRatingLimit", "TV-MA"),
                        blockedGenreIds = item.optJSONArray("blockedGenreIds")?.let { array ->
                            buildList { for (i in 0 until array.length()) add(array.optInt(i)) }
                        }.orEmpty(),
                        blockedTitles = item.optJSONArray("blockedTitles")?.let { array ->
                            buildList { for (i in 0 until array.length()) add(array.optString(i)) }
                        }.orEmpty(),
                        allowUnrated = item.optBoolean("allowUnrated", true),
                        kidsSearchEnabled = item.optBoolean("kidsSearchEnabled", true),
                        kidsAutoplayEnabled = item.optBoolean("kidsAutoplayEnabled", true),
                        avatarUrl = item.optString("avatarUrl"),
                        avatarData = item.optString("avatarData")
                    )
                )
            }
        }
        cachedProfiles = parsedProfiles
        cachedProfilesAtMs = System.currentTimeMillis()
        return parsedProfiles
    }

    private suspend fun ensureOwnerProfile() {
        val user = authRepository.currentUser
            ?: throw IllegalStateException("Sign in with your Vivid account to continue.")
        val reference = firestore.collection("users").document(user.uid)
            .collection("profiles").document("owner")
        val snapshot = reference.get(Source.SERVER).await()
        if (snapshot.exists()) {
            if (snapshot.getBoolean("isOwner") != true || snapshot.getLong("schemaVersion") != 1L) {
                throw IllegalStateException("Your Main Profile has an unsupported security record. Open Vivid on the website to repair it before continuing.")
            }
            return
        }

        val photoUrl = user.photoUrl?.toString()?.takeIf { it.startsWith("https://", ignoreCase = true) } ?: ""
        val timestamp = FieldValue.serverTimestamp()
        val owner = hashMapOf<String, Any>(
            "id" to "owner",
            "name" to (user.displayName?.trim()?.takeIf { it.isNotEmpty() }
                ?: user.email?.substringBefore("@")?.takeIf { it.isNotBlank() }
                ?: "Main Profile").take(48),
            "avatarId" to "aurora",
            "avatarUrl" to photoUrl,
            "avatarSource" to if (photoUrl.isNotEmpty()) "google" else "auto",
            "isKids" to false,
            "maturityLevel" to "adult",
            "movieRatingLimit" to "NC-17",
            "tvRatingLimit" to "TV-MA",
            "blockedGenreIds" to emptyList<Int>(),
            "blockedTitles" to emptyList<String>(),
            "allowUnrated" to true,
            "isOwner" to true,
            "schemaVersion" to 1L,
            "createdAt" to timestamp,
            "updatedAt" to timestamp
        )
        reference.set(owner).await()
    }

    /**
     * Copies legacy account-level library documents into the Main Profile.
     * The original source collections are never deleted. Every destination
     * collection is re-read and verified before the completion marker is set.
     */
    suspend fun migrateLegacyProfileData() {
        if (migrationComplete) return
        val user = authRepository.currentUser
            ?: throw IllegalStateException("Sign in to finish setting up your Vivid library.")
        val owner = firestore.collection("users").document(user.uid)
            .collection("profiles").document(OWNER_PROFILE_ID)
        val markerRef = owner.collection("migrations").document(MIGRATION_ID)
        val marker = markerRef.get(Source.SERVER).await()
        if (marker.getString("status") == "complete") {
            migrationComplete = true
            return
        }

        val summary = hashMapOf<String, Any>()
        for (collectionName in PROFILE_DATA_COLLECTIONS) {
            val sourceRef = firestore.collection("users").document(user.uid).collection(collectionName)
            val destinationRef = owner.collection(collectionName)
            val source = sourceRef.get(Source.SERVER).await()
            val destination = destinationRef.get(Source.SERVER).await()
            val destinationById = destination.documents.associateBy { it.id }
            val pending = source.documents.filter { sourceDocument ->
                val oldData = sourceDocument.data ?: emptyMap()
                val newData = destinationById[sourceDocument.id]?.data
                newData == null || latestDataTime(oldData) > latestDataTime(newData)
            }

            pending.chunked(350).forEach { chunk ->
                val batch = firestore.batch()
                chunk.forEach { document ->
                    val data = document.data ?: emptyMap()
                    batch.set(destinationRef.document(document.id), data)
                }
                batch.commit().await()
            }

            val verified = destinationRef.get(Source.SERVER).await()
            val verifiedById = verified.documents.associateBy { it.id }
            val missing = source.documents.filter { verifiedById[it.id] == null }
            val mismatched = pending.filter { document ->
                document.data != verifiedById[document.id]?.data
            }
            if (missing.isNotEmpty() || mismatched.isNotEmpty()) {
                throw IllegalStateException(
                    "Vivid could not verify the " + collectionName +
                        " library migration. Your original data is safe; retry the setup."
                )
            }
            summary[collectionName] = mapOf(
                "sourceCount" to source.size(),
                "destinationCount" to verified.size(),
                "copiedCount" to pending.size
            )
        }

        markerRef.set(
            mapOf(
                "migrationId" to MIGRATION_ID,
                "status" to "complete",
                "schemaVersion" to 1,
                "collections" to summary,
                "completedAt" to FieldValue.serverTimestamp()
            )
        ).await()
        migrationComplete = true
    }

    private fun latestDataTime(data: Map<String, Any>): Long {
        return listOf("updatedAt", "deletedAt", "occurredAt").maxOfOrNull { key ->
            when (val value = data[key]) {
                is Timestamp -> value.toDate().time
                is Number -> value.toLong()
                else -> 0L
            }
        } ?: 0L
    }

    suspend fun createProfile(
        name: String,
        avatarId: String,
        isKids: Boolean = false,
        kidsAgeBand: String = "older",
        kidsSearchEnabled: Boolean? = null,
        kidsAutoplayEnabled: Boolean? = null,
        blockedGenreIds: List<Int>? = null,
        blockedTitles: List<String>? = null,
        allowUnrated: Boolean? = null,
        movieRatingLimit: String? = null,
        tvRatingLimit: String? = null,
        avatarUrl: String? = null,
        avatarData: String? = null
    ): NativeProfile {
        require(name.trim().isNotEmpty() && name.trim().length <= 48)
        val body = JSONObject()
            .put("name", name.trim())
            .put("avatarId", avatarId)
            .put("avatarSource", when { !avatarData.isNullOrBlank() -> "upload"; !avatarUrl.isNullOrBlank() -> "google"; else -> "collection" })
            .put("isKids", isKids)
            .put("kidsAgeBand", kidsAgeBand)
        kidsSearchEnabled?.let { body.put("kidsSearchEnabled", it) }
        kidsAutoplayEnabled?.let { body.put("kidsAutoplayEnabled", it) }
        blockedGenreIds?.let { body.put("blockedGenreIds", JSONArray(it)) }
        blockedTitles?.let { body.put("blockedTitles", JSONArray(it)) }
        allowUnrated?.let { body.put("allowUnrated", it) }
        movieRatingLimit?.let { body.put("movieRatingLimit", it) }
        tvRatingLimit?.let { body.put("tvRatingLimit", it) }
        avatarUrl?.let { body.put("avatarUrl", it) }
        avatarData?.let { body.put("avatarData", it) }
        val response = request("/api/profiles", "POST", body)
        val profile = response.optJSONObject("profile") ?: error("Vivid did not return the new profile.")
        cachedProfiles = null
        return NativeProfile(
            id = profile.getString("id"),
            name = profile.optString("name"),
            avatarId = profile.optString("avatarId", "aurora"),
            hasPin = false,
            isKids = profile.optBoolean("isKids"),
            isOwner = profile.optBoolean("isOwner"),
            kidsAgeBand = profile.optString("kidsAgeBand"),
            movieRatingLimit = profile.optString("movieRatingLimit", "PG"),
            tvRatingLimit = profile.optString("tvRatingLimit", "TV-PG"),
            blockedGenreIds = profile.optJSONArray("blockedGenreIds")?.let { a -> buildList { for (i in 0 until a.length()) add(a.optInt(i)) } }.orEmpty(),
            blockedTitles = profile.optJSONArray("blockedTitles")?.let { a -> buildList { for (i in 0 until a.length()) add(a.optString(i)) } }.orEmpty(),
            allowUnrated = profile.optBoolean("allowUnrated", false),
            avatarUrl = profile.optString("avatarUrl"),
            avatarData = profile.optString("avatarData")
        )
    }

    suspend fun updateProfile(
        profile: NativeProfile,
        name: String,
        avatarId: String,
        isKids: Boolean? = null,
        kidsAgeBand: String? = null,
        kidsSearchEnabled: Boolean? = null,
        kidsAutoplayEnabled: Boolean? = null,
        blockedGenreIds: List<Int>? = null,
        blockedTitles: List<String>? = null,
        allowUnrated: Boolean? = null,
        movieRatingLimit: String? = null,
        tvRatingLimit: String? = null,
        avatarUrl: String? = null,
        avatarData: String? = null
    ) {
        require(name.trim().isNotEmpty() && name.trim().length <= 48)
        val body = JSONObject().put("profileId", profile.id).put("name", name.trim()).put("avatarId", avatarId)
        isKids?.let { body.put("isKids", it) }
        if (kidsAgeBand != null) {
            body.put("kidsAgeBand", kidsAgeBand)
            val limits = when (kidsAgeBand) {
                "little" -> "G" to "TV-Y"
                "younger" -> "PG" to "TV-Y7"
                "older" -> "PG" to "TV-PG"
                "teens" -> "PG-13" to "TV-14"
                else -> error("Choose a valid Kids age band.")
            }
            body.put("movieRatingLimit", limits.first)
                .put("tvRatingLimit", limits.second)
                .put("allowUnrated", false)
        }
        if (kidsSearchEnabled != null) body.put("kidsSearchEnabled", kidsSearchEnabled)
        if (kidsAutoplayEnabled != null) body.put("kidsAutoplayEnabled", kidsAutoplayEnabled)
        blockedGenreIds?.let { body.put("blockedGenreIds", JSONArray(it)) }
        blockedTitles?.let { body.put("blockedTitles", JSONArray(it)) }
        allowUnrated?.let { body.put("allowUnrated", it) }
        movieRatingLimit?.let { body.put("movieRatingLimit", it) }
        tvRatingLimit?.let { body.put("tvRatingLimit", it) }
        if (avatarUrl != null || avatarData != null) {
            val source = when {
                !avatarData.isNullOrBlank() -> "upload"
                !avatarUrl.isNullOrBlank() -> "google"
                else -> "collection"
            }
            body.put("avatarSource", source)
        }
        avatarUrl?.let { body.put("avatarUrl", it) }
        avatarData?.let { body.put("avatarData", it) }
        request("/api/profiles/update", "PATCH", body)
        cachedProfiles = null
    }

    suspend fun resetPin(profileId: String) {
        profilePinRequest("reset", profileId)
        cachedProfiles = null
    }

    suspend fun deleteProfile(profileId: String) {
        request("/api/profiles/delete", "DELETE", JSONObject().put("profileId", profileId))
        cachedProfiles = null
    }

    suspend fun setPin(profile: NativeProfile, newPin: String, currentPin: String? = null) {
        require(PIN.matches(newPin)) { "A profile PIN must contain four digits." }
        val details = JSONObject()
        if (profile.hasPin) {
            require(currentPin != null && PIN.matches(currentPin)) { "Enter the current four-digit PIN first." }
            val challenge = profilePinRequest("challenge", profile.id)
            details.put("currentPinHash", derivePinHash(currentPin, decodeSalt(challenge.optString("pinSalt")), challenge.optInt("iterations")))
        }
        val salt = ByteArray(PIN_SALT_BYTES).also { SecureRandom().nextBytes(it) }
        val encodedSalt = Base64.encodeToString(salt, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val hash = derivePinHash(newPin, salt, PIN_ITERATIONS)
        details.put("pinSalt", encodedSalt).put("pinHash", hash).put("iterations", PIN_ITERATIONS)
        val activeId = authRepository.currentUser?.getIdToken(false)?.await()?.claims?.get("profileId")
        details.put("openSession", activeId == profile.id)
        profilePinRequest("set", profile.id, details)
        cachedProfiles = null
    }

    suspend fun removePin(profile: NativeProfile, currentPin: String) {
        require(PIN.matches(currentPin)) { "Enter the current four-digit PIN." }
        val challenge = profilePinRequest("challenge", profile.id)
        val hash = derivePinHash(currentPin, decodeSalt(challenge.optString("pinSalt")), challenge.optInt("iterations"))
        profilePinRequest("remove", profile.id, JSONObject().put("currentPinHash", hash))
        cachedProfiles = null

        val activeProfileId = authRepository.currentUser?.getIdToken(false)?.await()?.claims?.get("profileId")
        if (activeProfileId == profile.id) {
            // Removing a PIN revokes that profile's sessions server-side.
            // Re-open the now-unprotected active profile so the app never
            // continues on a revoked local session.
            val selected = profilePinRequest("select", profile.id)
            val customToken = selected.optString("customToken")
            val sessionId = selected.optString("sessionId")
            require(customToken.isNotBlank() && PROFILE_ID.matches(sessionId)) {
                "Vivid removed the PIN but could not refresh the active profile session."
            }
            val accountUid = authRepository.currentUser?.uid
                ?: throw IllegalStateException("Your Vivid account is no longer signed in.")
            val user = authRepository.signInWithCustomToken(customToken)
            val claims = user.getIdToken(true).await().claims
            if (user.uid != accountUid || claims["profileId"] != profile.id || claims["profileSessionId"] != sessionId) {
                authRepository.signOut()
                throw SecurityException("Vivid could not confirm the refreshed profile session.")
            }
            sessionStore.save(accountUid, profile.id, sessionId)
        }
    }

    suspend fun selectProfile(profile: NativeProfile, pin: String? = null): String {
        if (!migrationComplete && profile.id != OWNER_PROFILE_ID) {
            throw IllegalStateException("Open your Main Profile once so Vivid can safely move your existing library into profile storage.")
        }
        val response = if (profile.hasPin) {
            require(pin != null && PIN.matches(pin)) { "Enter the profile's four-digit PIN." }
            val challenge = profilePinRequest("challenge", profile.id)
            val salt = decodeSalt(challenge.optString("pinSalt"))
            val iterations = challenge.optInt("iterations", 0)
            require(iterations in 100_000..1_000_000) { "Vivid returned invalid profile PIN security settings." }
            val pinHash = derivePinHash(pin, salt, iterations)
            profilePinRequest("verify", profile.id, JSONObject().put("pinHash", pinHash))
        } else {
            profilePinRequest("select", profile.id)
        }

        val customToken = response.optString("customToken")
        val sessionId = response.optString("sessionId")
        require(customToken.isNotBlank() && PROFILE_ID.matches(sessionId)) {
            "Vivid did not return a valid profile session."
        }

        val accountUid = authRepository.currentUser?.uid
            ?: throw IllegalStateException("Your Vivid account is no longer signed in.")
        val selectedUser = authRepository.signInWithCustomToken(customToken)
        if (selectedUser.uid != accountUid) {
            authRepository.signOut()
            throw SecurityException("The selected profile belongs to a different Vivid account.")
        }
        val claims = selectedUser.getIdToken(true).await().claims
        if (claims["profileId"] != profile.id || claims["profileSessionId"] != sessionId) {
            authRepository.signOut()
            throw SecurityException("Vivid could not verify the selected profile session.")
        }
        sessionStore.save(accountUid, profile.id, sessionId)
        if (profile.id == OWNER_PROFILE_ID) migrateLegacyProfileData()
        return profile.id
    }

    /**
     * Revalidates a live profile token on app start, or restores it using the
     * encrypted session identifier. Returns null when the chooser is required.
     */
    suspend fun restoreProfileSession(): String? {
        val user = authRepository.currentUser ?: return null
        runCatching { fetchProfiles() }.getOrElse { return null }
        val claims = runCatching { user.getIdToken(false).await().claims }.getOrDefault(emptyMap())
        val claimProfileId = claims["profileId"] as? String
        val claimSessionId = claims["profileSessionId"] as? String
        val stored = sessionStore.read(user.uid)
        val candidate = when {
            claimProfileId != null && claimSessionId != null &&
                PROFILE_ID.matches(claimProfileId) && PROFILE_ID.matches(claimSessionId) ->
                StoredProfileSession(claimProfileId, claimSessionId)
            stored != null -> stored
            else -> null
        } ?: return null
        if (!migrationComplete && candidate.profileId != OWNER_PROFILE_ID) {
            sessionStore.clear(user.uid)
            return null
        }

        if (claimProfileId == candidate.profileId && claimSessionId == candidate.sessionId) {
            try {
                profilePinRequest("validate", candidate.profileId)
                sessionStore.save(user.uid, candidate.profileId, candidate.sessionId)
                if (candidate.profileId == OWNER_PROFILE_ID) migrateLegacyProfileData()
                return candidate.profileId
            } catch (_: Exception) {
                // An expired/idle session may still be restored if the server
                // confirms the stored session ID; never trust local state alone.
            }
        }

        return try {
            val restored = profilePinRequest(
                "restore",
                candidate.profileId,
                JSONObject().put("sessionId", candidate.sessionId)
            )
            val customToken = restored.optString("customToken")
            val sessionId = restored.optString("sessionId")
            require(customToken.isNotBlank() && sessionId == candidate.sessionId)
            val restoredUser = authRepository.signInWithCustomToken(customToken)
            if (restoredUser.uid != user.uid) throw SecurityException("Restored Vivid session belongs to another account.")
            val restoredClaims = restoredUser.getIdToken(true).await().claims
            if (restoredClaims["profileId"] != candidate.profileId ||
                restoredClaims["profileSessionId"] != candidate.sessionId) {
                throw SecurityException("Vivid could not confirm the restored profile.")
            }
            sessionStore.save(user.uid, candidate.profileId, candidate.sessionId)
            if (candidate.profileId == OWNER_PROFILE_ID) migrateLegacyProfileData()
            candidate.profileId
        } catch (_: Exception) {
            sessionStore.clear(user.uid)
            null
        }
    }

    fun googleAccountPhotoUrl(): String = authRepository.currentUser?.photoUrl?.toString()
        ?.takeIf { it.startsWith("https://", ignoreCase = true) }.orEmpty()

    fun clearSession(uid: String) = sessionStore.clear(uid)

    private suspend fun profilePinRequest(
        action: String,
        profileId: String,
        details: JSONObject = JSONObject()
    ): JSONObject {
        val body = JSONObject().put("action", action).put("profileId", profileId)
        val keys = details.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            body.put(key, details.get(key))
        }
        return request("/api/profile-pin", "POST", body)
    }

    private suspend fun request(
        path: String,
        method: String = "GET",
        body: JSONObject? = null
    ): JSONObject {
        val user = authRepository.currentUser
            ?: throw IllegalStateException("Sign in with your Vivid account to continue.")
        val token = user.getIdToken(false).await().token
            ?: throw IllegalStateException("Your Vivid sign-in could not be refreshed.")
        val appCheckToken = appCheck.getAppCheckToken(false).await().token

        return withContext(Dispatchers.IO) {
            val builder = Request.Builder()
                .url(API_ORIGIN + path)
                .header("Accept", "application/json")
                .header("Authorization", "Bearer " + token)
                .header("X-Vivid-Client", "android-native")
                .header("X-Firebase-AppCheck", appCheckToken)
            if (body == null) {
                builder.get()
            } else {
                builder.method(method, body.toString().toRequestBody(JSON_MEDIA_TYPE))
            }
            httpClient.newCall(builder.build()).execute().use { response ->
                val responseText = response.body?.string().orEmpty()
                val payload = runCatching { JSONObject(responseText) }.getOrElse { JSONObject() }
                if (!response.isSuccessful || !payload.optBoolean("ok", true)) {
                    throw ProfileApiException(
                        payload.optString("message").ifBlank { "Vivid profile service is temporarily unavailable." },
                        payload.optString("code", "profile-request-failed"),
                        payload.optLong("retryAfterMs", 0)
                    )
                }
                payload
            }
        }
    }

    private suspend fun derivePinHash(pin: String, salt: ByteArray, iterations: Int): String = withContext(Dispatchers.Default) {
        require(PIN.matches(pin)) { "Enter a four-digit profile PIN." }
        val spec = PBEKeySpec(pin.toCharArray(), salt, iterations, PIN_HASH_BITS)
        try {
            val bytes = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                .generateSecret(spec).encoded
            Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        } finally {
            spec.clearPassword()
        }
    }

    private fun decodeSalt(encoded: String): ByteArray {
        val normalized = encoded.replace('-', '+').replace('_', '/')
        val padded = normalized + "=".repeat((4 - normalized.length % 4) % 4)
        val salt = try {
            Base64.decode(padded, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            throw IllegalStateException("Vivid returned invalid profile PIN security data.")
        }
        require(salt.size == PIN_SALT_BYTES) { "Vivid returned invalid profile PIN security data." }
        return salt
    }

    private companion object {
        const val PROFILE_CACHE_TTL_MS = 15_000L
        const val API_ORIGIN = "https://vivid-cinema.pages.dev"
        val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        const val CONNECT_TIMEOUT_MS = 10_000
        const val READ_TIMEOUT_MS = 15_000
        const val PIN_SALT_BYTES = 16
        const val PIN_HASH_BITS = 256
        const val PIN_ITERATIONS = 600000
        const val OWNER_PROFILE_ID = "owner"
        const val MIGRATION_ID = "account-data-to-owner-profile-v1"
        val PROFILE_DATA_COLLECTIONS = listOf(
            "favorites", "watchLater", "history", "completed", "progress",
            "libraryTombstones", "feedback", "events", "taste", "animePreferences", "achievements"
        )
        val PROFILE_ID = Regex("^[A-Za-z0-9_-]{1,64}$")
        val PIN = Regex("^\\d{4}$")
    }
}
