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
    val status: String,
    val contentId: String = "",
    val mediaType: String = "movie",
    val posterPath: String = "",
    val releaseDate: String = ""
)

data class WatchRoomActiveScreening(
    val sessionId: String,
    val queueItemId: String,
    val contentId: String,
    val mediaType: String,
    val season: Int?,
    val episode: Int?,
    val title: String,
    val startedAt: Long
)

data class WatchRoomPlaybackState(
    val sessionId: String,
    val provider: String,
    val contentId: String,
    val mediaType: String,
    val season: Int?,
    val episode: Int?,
    val status: String,
    val position: Double,
    val duration: Double,
    val revision: Long,
    val updatedAt: Long,
    val controllerUid: String
)

data class WatchRoomPlaybackSnapshot(
    val role: String,
    val playback: WatchRoomPlaybackState?,
    val serverTime: Long,
    val clockOffsetMs: Long = 0L
)

data class WatchRoomPlaybackPublishResult(
    val accepted: Boolean,
    val reason: String?,
    val revision: Long
)

data class WatchRoomLobby(
    val roomId: String,
    val name: String,
    val status: String,
    val members: List<WatchRoomMember>,
    val queue: List<WatchRoomQueueItem>,
    val chat: List<WatchRoomChatMessage>,
    val activeScreening: WatchRoomActiveScreening? = null,
    val allowGuestPlaybackControl: Boolean = false,
    val allowGuestPlayerSelection: Boolean = false,
    val selectedPlayerId: String = "player1",
    val selectedProviderId: String = "bingeapi"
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
                    WatchRoomQueueItem(
                        id = it.optString("id"),
                        title = it.optString("title"),
                        voteCount = it.optInt("voteCount"),
                        status = it.optString("status"),
                        contentId = it.optString("contentId"),
                        mediaType = it.optString("mediaType", "movie"),
                        posterPath = it.optString("posterPath"),
                        releaseDate = it.optString("releaseDate")
                    )
                }
            },
            chat = (0 until chat.length()).mapNotNull { i ->
                chat.optJSONObject(i)?.let {
                    val uid = it.optString("uid")
                    WatchRoomChatMessage(it.optString("id"), memberNames[uid] ?: "Vivid member",
                        it.optString("text"), it.optLong("createdAt"))
                }
            },
            activeScreening = room.optJSONObject("activeScreening")?.let { screening ->
                WatchRoomActiveScreening(
                    sessionId = screening.optString("sessionId"),
                    queueItemId = screening.optString("queueItemId"),
                    contentId = screening.optString("contentId"),
                    mediaType = screening.optString("mediaType", "movie"),
                    season = if (screening.isNull("season")) null else screening.optInt("season"),
                    episode = if (screening.isNull("episode")) null else screening.optInt("episode"),
                    title = screening.optString("title"),
                    startedAt = screening.optLong("startedAt")
                ).takeIf { it.sessionId.isNotBlank() && it.contentId.isNotBlank() }
            },
            allowGuestPlaybackControl = room.optBoolean("allowGuestPlaybackControl"),
            allowGuestPlayerSelection = room.optBoolean("allowGuestPlayerSelection"),
            selectedPlayerId = if (room.optString("selectedPlayerId") == "player2") "player2" else "player1",
            selectedProviderId = if (room.optString("selectedPlayerId") == "player2") {
                if (room.optString("selectedProviderId") == "cinesrc") "cinesrc" else "cinesrc"
            } else {
                if (room.optString("selectedProviderId") == "embedwave") "embedwave" else "bingeapi"
            }
        )
    }

    suspend fun addQueueItem(
        roomId: String,
        title: String,
        contentId: String,
        mediaType: String,
        posterPath: String,
        releaseDate: String,
        appCheckToken: String
    ) {
        call(
            "addWatchRoomQueueItem",
            JSONObject()
                .put("roomId", roomId)
                .put("title", title)
                .put("contentId", contentId)
                .put("mediaType", mediaType)
                .put("posterPath", posterPath)
                .put("releaseDate", releaseDate),
            appCheckToken
        )
    }

    suspend fun startScreening(
        roomId: String,
        itemId: String,
        season: Int,
        episode: Int,
        appCheckToken: String
    ): WatchRoomActiveScreening {
        val data = call(
            "startWatchRoomScreening",
            JSONObject().put("roomId", roomId).put("itemId", itemId)
                .put("season", season).put("episode", episode),
            appCheckToken
        )
        val screening = data.optJSONObject("screening")
            ?: throw IOException("Vivid did not return the active screening.")
        return WatchRoomActiveScreening(
            sessionId = screening.optString("sessionId"),
            queueItemId = screening.optString("queueItemId"),
            contentId = screening.optString("contentId"),
            mediaType = screening.optString("mediaType", "movie"),
            season = if (screening.isNull("season")) null else screening.optInt("season"),
            episode = if (screening.isNull("episode")) null else screening.optInt("episode"),
            title = screening.optString("title"),
            startedAt = screening.optLong("startedAt")
        )
    }

    suspend fun setPlayerSelection(roomId: String, playerId: String, providerId: String, appCheckToken: String) {
        if (playerId !in setOf("player1", "player2")) throw IOException("Choose a valid Vivid player.")
        val allowedProviders = if (playerId == "player1") setOf("bingeapi", "embedwave")
            else setOf("moviesapi", "vidsrc-embed", "cinesrc", "vidfast", "vidlink")
        if (providerId !in allowedProviders) throw IOException("Choose a valid server for this player.")
        call(
            "setWatchRoomPlayerSelection",
            JSONObject().put("roomId", roomId).put("playerId", playerId).put("providerId", providerId),
            appCheckToken
        )
    }

    suspend fun playbackSnapshot(roomId: String, appCheckToken: String): WatchRoomPlaybackSnapshot {
        val data = call("getWatchRoomPlaybackSnapshot", JSONObject().put("roomId", roomId), appCheckToken)
        val value = data.optJSONObject("playback")
        val playback = value?.let {
            WatchRoomPlaybackState(
                sessionId = it.optString("sessionId"),
                provider = it.optString("provider"),
                contentId = it.optString("contentId"),
                mediaType = it.optString("mediaType", "movie"),
                season = if (it.isNull("season")) null else it.optInt("season"),
                episode = if (it.isNull("episode")) null else it.optInt("episode"),
                status = it.optString("status", "paused"),
                position = it.optDouble("position", 0.0),
                duration = it.optDouble("duration", 0.0),
                revision = it.optLong("revision"),
                updatedAt = it.optLong("updatedAt"),
                controllerUid = it.optString("controllerUid")
            )
        }
        return WatchRoomPlaybackSnapshot(
            role = data.optString("role"),
            playback = playback,
            serverTime = data.optLong("serverTime")
        )
    }

    suspend fun publishPlayback(
        roomId: String,
        screening: WatchRoomActiveScreening,
        provider: String,
        eventType: String,
        status: String,
        position: Double,
        duration: Double,
        expectedRevision: Long,
        appCheckToken: String
    ): WatchRoomPlaybackPublishResult {
        val data = call(
            "publishWatchRoomPlayback",
            JSONObject()
                .put("roomId", roomId)
                .put("sessionId", screening.sessionId)
                .put("provider", provider)
                .put("eventType", eventType)
                .put("status", status)
                .put("contentId", screening.contentId)
                .put("mediaType", screening.mediaType)
                .put("season", screening.season)
                .put("episode", screening.episode)
                .put("position", position)
                .put("duration", duration)
                .put("expectedRevision", expectedRevision),
            appCheckToken
        )
        return WatchRoomPlaybackPublishResult(
            accepted = data.optBoolean("accepted"),
            reason = data.optString("reason").takeIf { it.isNotBlank() },
            revision = data.optLong("revision")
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
