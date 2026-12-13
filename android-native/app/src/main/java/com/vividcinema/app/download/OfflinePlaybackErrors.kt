package com.vividcinema.app.download

/** Keeps playback failures understandable; diagnostics stay in Logcat. */
internal object OfflinePlaybackErrors {
    fun message(details: String): String {
        val value = details.lowercase()
        return when {
            listOf("hevc", "h.265", "h265", "no_exceeds_capabilities", "c2.unisoc.hevc",
                "av1", "vp9", "decoder", "codec", "mediacodecvideorenderer",
                "no_unsupported_type").any(value::contains) ->
                "This video format isn't supported on this device. Try another version."
            listOf("source", "file not found", "enoent", "no such file", "open failed").any(value::contains) ->
                "This download is unavailable. Download it again, then try playing it."
            listOf("malformed", "parser", "unexpected end", "truncated").any(value::contains) ->
                "This download may be incomplete. Remove it and download it again."
            listOf("behind live window", "position out of range", "seek").any(value::contains) ->
                "We couldn't continue from that point. Try starting the video again."
            listOf("timeout", "connection", "network", "http").any(value::contains) ->
                "We couldn't read this video. Check your connection and try again."
            else ->
                "We couldn't play this video. Try again or choose another version."
        }
    }
}
