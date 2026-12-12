package com.vividcinema.app.data.profile

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.ktx.auth
import com.vividcinema.app.core.network.VividHttpClient
import com.vividcinema.app.domain.model.VividProfile
import kotlinx.coroutines.tasks.await
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

class ProfileRepository(private val auth: FirebaseAuth) {
    private val endpoint = "https://vivid-cinema.pages.dev/api/profiles"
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
}
