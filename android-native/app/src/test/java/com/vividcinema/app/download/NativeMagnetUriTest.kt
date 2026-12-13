package com.vividcinema.app.download

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeMagnetUriTest {
    private val hash = "0123456789abcdef0123456789abcdef01234567"

    @Test
    fun addsNativeTrackerRoutesWithoutRemovingBrowserTrackers() {
        val original = "magnet:?xt=urn:btih:$hash&dn=Example&tr=wss%3A%2F%2Ftracker.webtorrent.dev"
        val resolved = NativeMagnetUri.withFallbackTrackers(original)

        assertTrue(resolved.startsWith(original))
        assertTrue(resolved.contains("udp%3A%2F%2Ftracker.opentrackr.org"))
        assertTrue(resolved.contains("https%3A%2F%2Ftracker.tamersunion.org"))
        assertEquals(6, NativeMagnetUri.trackerCount(resolved))
    }

    @Test
    fun addingFallbackTrackersIsIdempotent() {
        val original = "magnet:?xt=urn:btih:$hash"
        val once = NativeMagnetUri.withFallbackTrackers(original)
        val twice = NativeMagnetUri.withFallbackTrackers(once)

        assertEquals(once, twice)
        assertEquals(5, NativeMagnetUri.trackerCount(twice))
    }

    @Test
    fun rejectsMagnetsWithoutSupportedInfoHash() {
        val error = runCatching {
            NativeMagnetUri.withFallbackTrackers("magnet:?dn=missing-hash")
        }.exceptionOrNull()

        assertTrue(error is IllegalArgumentException)
    }
    @Test
    fun forwardsOnlySafeHttpsWebSeedsIntoNativeMagnet() {
        val original = "magnet:?xt=urn:btih:$hash"
        val resolved = NativeMagnetUri.withFallbackTrackers(
            original,
            listOf(
                "https://cdn.example.org/torrent/movie.mp4",
                "http://insecure.example.org/movie.mp4",
                "https://localhost/movie.mp4",
                "https://cdn.example.org/torrent/movie.mp4"
            )
        )

        assertEquals(1, NativeMagnetUri.webSeedCount(resolved))
        assertTrue(resolved.contains("ws=https%3A%2F%2Fcdn.example.org"))
        assertTrue(!resolved.contains("insecure.example.org"))
        assertTrue(!resolved.contains("localhost"))
    }

}
