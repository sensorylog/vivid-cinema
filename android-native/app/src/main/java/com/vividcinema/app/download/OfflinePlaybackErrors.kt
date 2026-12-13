package com.vividcinema.app.download

internal object OfflinePlaybackErrors {
    fun message(details: String): String {
        val value = details.lowercase()
        return when {
            listOf("hevc", "h.265", "h265", "no_exceeds_capabilities", "c2.unisoc.hevc").any(value::contains) ->
                "This video uses HEVC / H.265 at settings this phone cannot decode. Try an H.264 / AVC release. Lower resolution alone may not fix a 10-bit HEVC profile."
            listOf("decoder", "codec", "mediacodecvideorenderer", "no_unsupported_type").any(value::contains) ->
                "This phone does not have a compatible decoder for this video format. Choose a release marked H.264 / AVC."
            listOf("source", "file not found", "enoent", "no such file", "open failed").any(value::contains) ->
                "Vivid could not open the downloaded file. It may have been moved, removed or incompletely saved. Download it again."
            listOf("malformed", "parser", "unexpected end", "truncated").any(value::contains) ->
                "The media file appears incomplete or damaged. Remove this copy and download the release again."
            listOf("behind live window", "position out of range", "seek").any(value::contains) ->
                "Vivid could not seek to this position in the media. Try restarting playback from the beginning."
            listOf("timeout", "connection", "network", "http").any(value::contains) ->
                "Vivid could not read part of this media. Check the connection if this item is not fully stored offline, then retry."
            else ->
                "Vivid could not play this file. Retry playback; if it fails again, try another release marked H.264 / AVC."
        }
    }
}
