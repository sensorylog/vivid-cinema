/*
 * Adapted from Reikai TorrentFileSelection.kt, GPL-3.0.
 * Modified for Vivid Cinema on 12 December 2026.
 */
package com.vividcinema.app.download

internal object VividTorrentFileSelection {
    private val videoExtensions = listOf(
        ".mp4", ".mkv", ".avi", ".webm", ".mov", ".m4v", ".ts", ".flv", ".ogv", ".mpg", ".mpeg"
    )

    fun select(
        fileCount: Int,
        requestedIndex: Int?,
        sizeAt: (Int) -> Long,
        nameAt: (Int) -> String
    ): Int {
        if (requestedIndex != null) {
            require(requestedIndex in 0 until fileCount) { "The selected file index is invalid." }
            require(isVideo(nameAt(requestedIndex))) { "The selected torrent file is not a video." }
            return requestedIndex
        }
        var best = -1
        var bestSize = -1L
        for (index in 0 until fileCount) {
            if (isVideo(nameAt(index)) && sizeAt(index) > bestSize) {
                best = index
                bestSize = sizeAt(index)
            }
        }
        check(best >= 0) { "This torrent does not contain a supported video file." }
        return best
    }

    private fun isVideo(name: String): Boolean {
        val lower = name.lowercase()
        val base = lower.substringAfterLast('/').substringAfterLast('\\')
        if (Regex("(^|[ ._-])(sample|trailer|preview|proof)([ ._-]|$)").containsMatchIn(base)) return false
        return videoExtensions.any { base.endsWith(it) }
    }
}
