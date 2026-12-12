package com.vividcinema.app.data.profile

import com.google.firebase.auth.FirebaseAuth
import com.vividcinema.app.core.network.VividHttpClient
import com.vividcinema.app.core.profile.ProfilePinHasher
import com.vividcinema.app.domain.model.VividProfile
import kotlinx.coroutines.tasks.await
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.security.SecureRandom
import java.util.Base64

class ProfileRepository(private val auth: FirebaseAuth) {
    private class ProfileRequestException(val statusCode: Int, message: String) : IOException(message)
    private val endpoint = "https://vivid-cinema.pages.dev/api/profiles"
    private val pinEndpoint = "https://vivid-cinema.pages.dev/api/profile-pin"

    suspend fun list(): List<VividProfile> {
        val token = auth.currentUser?.getIdToken(false)?.await()?.token ?: return emptyList()
        val request = Request.Builder().url(endpoint).header("Authorization", "Bearer " + token).get().build()
        return VividHttpClient.client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("Vivid profiles could not be loaded (" + response.code + ").")
            val root = JSONObject(response.body?.string() ?: "{}")
            val array = root.optJSONArray("profiles") ?: return@use emptyList()
            (0 until array.length()).mapNotNull { index ->
                val item = array.optJSONObject(index) ?: return@mapNotNull null
                VividProfile(item.optString("id"), item.optString("name"), item.optString("avatarId"),
                    item.optBoolean("isKids"), item.optBoolean("hasPin"))
            }
        }
    }

    suspend fun create(name: String): List<VividProfile> {
        val token = auth.currentUser?.getIdToken(false)?.await()?.token ?: throw IOException("Sign in to create a profile.")
        val body = JSONObject().put("name", name.trim()).put("avatarId", "aurora").put("avatarSource", "collection")
            .toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url(endpoint).header("Authorization", "Bearer " + token).post(body).build()
        VividHttpClient.client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                val message = runCatching { JSONObject(response.body?.string() ?: "{}").optString("message") }.getOrNull()
                throw IOException(message?.takeIf { it.isNotBlank() } ?: "Vivid could not create this profile.")
            }
        }
        return list()
    }

    suspend fun update(profileId: String, name: String, avatarId: String): List<VividProfile> {
        val token = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in to edit profiles.")
        val body = JSONObject().put("profileId", profileId).put("name", name.trim())
            .put("avatarId", avatarId).put("avatarSource", "collection")
            .toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url("$endpoint/update")
            .header("Authorization", "Bearer " + token)
            .header("Origin", "https://vivid-cinema.pages.dev")
            .patch(body).build()
        executeProfileMutation(request, "Vivid could not update this profile.")
        return list()
    }

    suspend fun delete(profileId: String): List<VividProfile> {
        if (profileId == "owner") throw IOException("The Main Profile cannot be deleted.")
        val token = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in to delete profiles.")
        val body = JSONObject().put("profileId", profileId)
            .toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url("$endpoint/delete")
            .header("Authorization", "Bearer " + token)
            .header("Origin", "https://vivid-cinema.pages.dev")
            .method("DELETE", body).build()
        executeProfileMutation(request, "Vivid could not delete this profile.")
        return list()
    }

    suspend fun setPin(profileId: String, newPin: String, currentPin: String = "", openSession: Boolean = false) {
        if (!Regex("^\\d{4}$").matches(newPin)) throw IOException("Enter a four-digit profile PIN.")
        val token = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in to secure this profile.")
        var currentPinHash = ""
        if (currentPin.isNotBlank()) {
            val challenge = profilePinRequest(token, JSONObject().put("action", "challenge").put("profileId", profileId))
            currentPinHash = ProfilePinHasher.derive(
                currentPin, ProfilePinHasher.decodeSalt(challenge.getString("pinSalt")), challenge.getInt("iterations")
            )
        }
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val saltEncoded = Base64.getUrlEncoder().withoutPadding().encodeToString(salt)
        val payload = JSONObject().put("action", "set").put("profileId", profileId)
            .put("pinSalt", saltEncoded)
            .put("pinHash", ProfilePinHasher.derive(newPin, salt, 600000))
            .put("iterations", 600000)
            .put("openSession", openSession)
        if (currentPinHash.isNotBlank()) payload.put("currentPinHash", currentPinHash)
        profilePinRequest(token, payload)
    }

    suspend fun resetPin(profileId: String) {
        val token = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in again to reset this profile PIN.")
        profilePinRequest(token, JSONObject().put("action", "reset").put("profileId", profileId))
    }

    suspend fun removePin(profileId: String, currentPin: String) {
        if (!Regex("^\\d{4}$").matches(currentPin)) throw IOException("Enter the current four-digit profile PIN.")
        val token = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in to manage profile security.")
        val challenge = profilePinRequest(token, JSONObject().put("action", "challenge").put("profileId", profileId))
        val currentPinHash = ProfilePinHasher.derive(
            currentPin, ProfilePinHasher.decodeSalt(challenge.getString("pinSalt")), challenge.getInt("iterations")
        )
        profilePinRequest(token, JSONObject().put("action", "remove").put("profileId", profileId).put("currentPinHash", currentPinHash))
    }

    private fun executeProfileMutation(request: Request, fallback: String) {
        VividHttpClient.client.newCall(request).execute().use { response ->
            val result = runCatching { JSONObject(response.body?.string() ?: "{}") }.getOrDefault(JSONObject())
            if (!response.isSuccessful || !result.optBoolean("ok")) {
                throw IOException(result.optString("message").takeIf { it.isNotBlank() } ?: fallback)
            }
        }
    }

    /**
     * Uses the existing Cloudflare profile-pin contract. PINs are never sent
     * in plaintext: the native client derives the same PBKDF2 verifier as web.
     */
    suspend fun selectProfile(profileId: String, pin: String? = null): String {
        val user = auth.currentUser ?: throw IOException("Sign in to switch profiles.")
        val token = user.getIdToken(false).await()?.token ?: throw IOException("Your Vivid sign-in token could not be refreshed.")
        val details = if (pin.isNullOrBlank()) {
            JSONObject().put("action", "select").put("profileId", profileId)
        } else {
            if (!Regex("^\\d{4}$").matches(pin)) throw IOException("Enter the four-digit profile PIN.")
            val challenge = profilePinRequest(token, JSONObject().put("action", "challenge").put("profileId", profileId))
            val salt = ProfilePinHasher.decodeSalt(challenge.getString("pinSalt"))
            val iterations = challenge.getInt("iterations")
            val verifier = ProfilePinHasher.derive(pin, salt, iterations)
            JSONObject().put("action", "verify").put("profileId", profileId).put("pinHash", verifier)
        }
        val result = profilePinRequest(token, details)
        val customToken = result.optString("customToken")
        if (customToken.isBlank()) throw IOException("Vivid did not return a secure profile session.")
        return customToken
    }

    suspend fun validateProfileSession(profileId: String): Boolean {
        val token = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in to validate your profile session.")
        return try {
            profilePinRequest(token, JSONObject().put("action", "validate").put("profileId", profileId))
            true
        } catch (error: ProfileRequestException) {
            if (error.statusCode == 401 || error.statusCode == 403) false else throw error
        }
    }

    private fun profilePinRequest(token: String, payload: JSONObject): JSONObject {
        val body = payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url(pinEndpoint)
            .header("Authorization", "Bearer " + token)
            .header("Origin", "https://vivid-cinema.pages.dev")
            .post(body).build()
        return VividHttpClient.client.newCall(request).execute().use { response ->
            val result = JSONObject(response.body?.string() ?: "{}")
            if (!response.isSuccessful || !result.optBoolean("ok")) {
                val message = result.optString("message").takeIf { it.isNotBlank() }
                    ?: "Vivid could not verify this profile."
                throw ProfileRequestException(response.code, message)
            }
            result
        }
    }


}
