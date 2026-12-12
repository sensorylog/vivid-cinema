package com.vividcinema.app.data.watchrooms

import com.google.firebase.auth.FirebaseAuth
import com.vividcinema.app.core.network.VividHttpClient
import kotlinx.coroutines.tasks.await
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

data class WatchRoomCreated(val roomId: String, val inviteCode: String)

data class WatchRoomVoiceCredentials(val url: String, val roomName: String, val token: String, val expiresAt: Long)

data class WatchRoomSummary(
    val roomId: String,
    val name: String,
    val filmTitle: String,
    val role: String,
    val status: String,
    val memberCount: Int
)

data class WatchRoomMember(
    val uid: String,
    val displayName: String,
    val role: String,
    val isOnline: Boolean
)

data class WatchRoomChatMessage(
    val id: String,
    val displayName: String,
    val text: String,
    val createdAt: Long
)

data class WatchRoomQueueItem(
    val id: String,
    val title: String,
    val voteCount: Int,
    val status: String
)

data class WatchRoomLobby(
    val roomId: String,
    val name: String,
    val status: String,
    val members: List<WatchRoomMember>,
    val queue: List<WatchRoomQueueItem>,
    val chat: List<WatchRoomChatMessage>
)

class WatchRoomsRepository(private val auth: FirebaseAuth) {
    private val endpoint = "https://vivid-cinema.pages.dev/api/watch-rooms"

    suspend fun dashboard(appCheckToken: String): List<WatchRoomSummary> {
        val data = call("getWatchRoomDashboard", JSONObject(), appCheckToken)
        val rooms = data.optJSONArray("rooms") ?: JSONArray()
        return (0 until rooms.length()).mapNotNull { index ->
            val room = rooms.optJSONObject(index) ?: return@mapNotNull null
            WatchRoomSummary(
                roomId = room.optString("roomId"),
                name = room.optString("name", "Private screening"),
                filmTitle = room.optString("filmTitle"),
                role = room.optString("role", "guest"),
                status = room.optString("status", "open"),
                memberCount = room.optInt("memberCount", 1)
            ).takeIf { it.roomId.isNotBlank() }
        }
    }

    suspend fun createRoom(name: String, filmTitle: String, appCheckToken: String): WatchRoomCreated {
        val data = call("createWatchRoom", JSONObject().put("name", name.trim()).put("filmTitle", filmTitle.trim()), appCheckToken)
        val inviteCode = data.optString("inviteCode")
        val roomId = data.optString("roomId")
        if (inviteCode.isBlank() || roomId.isBlank()) throw IOException("Vivid created the room but did not return its room invitation.")
        return WatchRoomCreated(roomId, inviteCode)
    }

    suspend fun redeemInvitation(code: String, appCheckToken: String): String {
        val data = call("redeemWatchInvitation", JSONObject().put("inviteCode", code.trim().uppercase()).put("expectedTargetType", "room"), appCheckToken)
        if (data.optString("targetType") != "room") throw IOException("That invitation is not for a Watch Room.")
        return data.optString("targetId").takeIf { it.isNotBlank() }
            ?: throw IOException("Vivid could not identify the invited room.")
    }

    suspend fun lobby(roomId: String, appCheckToken: String): WatchRoomLobby {
        call("heartbeatWatchRoom", JSONObject().put("roomId", roomId), appCheckToken)
        val data = call("getWatchRoomLobbySnapshot", JSONObject().put("roomId", roomId), appCheckToken)
        val room = data.optJSONObject("room") ?: JSONObject()
        val members = data.optJSONArray("members") ?: JSONArray()
        val queue = data.optJSONArray("queue") ?: JSONArray()
        val chat = data.optJSONArray("chat") ?: JSONArray()
        val memberNames = (0 until members.length()).mapNotNull { i ->
            members.optJSONObject(i)?.let { it.optString("uid") to it.optString("displayName", "Vivid member") }
        }.toMap()
        return WatchRoomLobby(
            roomId = roomId,
            name = room.optString("name", "Private screening"),
            status = room.optString("status", "open"),
            members = (0 until members.length()).mapNotNull { i ->
                members.optJSONObject(i)?.let {
                    WatchRoomMember(it.optString("uid"), it.optString("displayName", "Vivid member"),
                        it.optString("role", "guest"), it.optBoolean("isOnline"))
                }
            },
            queue = (0 until queue.length()).mapNotNull { i ->
                queue.optJSONObject(i)?.let {
                    WatchRoomQueueItem(it.optString("id"), it.optString("title"),
                        it.optInt("voteCount"), it.optString("status"))
                }
            },
            chat = (0 until chat.length()).mapNotNull { i ->
                chat.optJSONObject(i)?.let {
                    val uid = it.optString("uid")
                    WatchRoomChatMessage(it.optString("id"), memberNames[uid] ?: "Vivid member",
                        it.optString("text"), it.optLong("createdAt"))
                }
            }
        )
    }

    suspend fun createInvitation(roomId: String, appCheckToken: String): String {
        val data = call("createWatchInvitation", JSONObject().put("targetType", "room").put("targetId", roomId), appCheckToken)
        return data.optString("inviteCode").takeIf { it.isNotBlank() }
            ?: throw IOException("Vivid could not create a room invitation.")
    }

    suspend fun sendMessage(roomId: String, message: String, appCheckToken: String) {
        call("sendWatchRoomMessage", JSONObject().put("roomId", roomId).put("text", message.trim()), appCheckToken)
    }

    suspend fun leaveRoom(roomId: String, appCheckToken: String) {
        call("leaveWatchRoom", JSONObject().put("roomId", roomId), appCheckToken)
    }

    suspend fun voiceCredentials(roomId: String, appCheckToken: String): WatchRoomVoiceCredentials {
        val data = call("getWatchRoomVoiceToken", JSONObject().put("roomId", roomId), appCheckToken)
        val url = data.optString("url")
        val roomName = data.optString("roomName")
        val token = data.optString("token")
        if (!url.startsWith("wss://") || roomName.isBlank() || token.isBlank()) {
            throw IOException("The voice service returned incomplete connection details.")
        }
        return WatchRoomVoiceCredentials(url, roomName, token, data.optLong("expiresAt"))
    }

    private suspend fun call(action: String, data: JSONObject, appCheckToken: String): JSONObject {
        val idToken = auth.currentUser?.getIdToken(false)?.await()?.token
            ?: throw IOException("Sign in to your Vivid account to use Watch Rooms.")
        if (appCheckToken.isBlank()) throw IOException("Cloudflare verification is required before using Watch Rooms.")
        val payload = JSONObject().put("action", action).put("data", data)
            .toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder().url(endpoint)
            .header("Authorization", "Bearer " + idToken)
            .header("X-Firebase-AppCheck", appCheckToken)
            .header("Origin", "https://vivid-cinema.pages.dev")
            .post(payload).build()
        return VividHttpClient.client.newCall(request).execute().use { response ->
            val root = JSONObject(response.body?.string() ?: "{}")
            if (!response.isSuccessful || !root.optBoolean("ok")) {
                throw IOException(root.optString("message").takeIf { it.isNotBlank() }
                    ?: "Vivid couldn't complete the Watch Rooms request.")
            }
            root.optJSONObject("data") ?: JSONObject()
        }
    }
}
