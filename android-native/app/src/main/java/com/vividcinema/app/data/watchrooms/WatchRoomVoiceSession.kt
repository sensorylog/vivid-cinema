package com.vividcinema.app.data.watchrooms

import android.content.Context
import io.livekit.android.LiveKit
import io.livekit.android.room.Room
import java.io.IOException

/**
 * Owns the native LiveKit audio connection for one private Watch Room.
 * Credentials are always requested from Vivid's authenticated server API.
 */
class WatchRoomVoiceSession(context: Context) {
    private val appContext = context.applicationContext
    private var room: Room? = null

    val isConnected: Boolean
        get() = room != null

    suspend fun join(url: String, token: String) {
        if (!url.startsWith("wss://") || token.isBlank()) {
            throw IOException("Vivid returned invalid voice connection details.")
        }
        leave()
        val nextRoom = LiveKit.create(appContext)
        try {
            nextRoom.connect(url, token)
            nextRoom.localParticipant.setMicrophoneEnabled(true)
            room = nextRoom
        } catch (error: Exception) {
            runCatching { nextRoom.disconnect() }
            throw error
        }
    }

    suspend fun setMuted(muted: Boolean) {
        val activeRoom = room ?: throw IOException("Join the room voice call first.")
        activeRoom.localParticipant.setMicrophoneEnabled(!muted)
    }

    suspend fun leave() {
        val activeRoom = room ?: return
        room = null
        activeRoom.disconnect()
    }

    fun release() {
        val activeRoom = room ?: return
        room = null
        activeRoom.disconnect()
    }
}
