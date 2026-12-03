package com.vividcinema.app.data.download

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineDownloadGrantTest {
    private fun grant(expiry: Long) = OfflineDownloadGrant(
        contentId = "movie:550",
        releaseId = "1080p",
        profileId = "owner",
        providerId = "licensed-provider",
        sourceType = "https",
        sourceUrl = "https://downloads.example.org/movie.mp4",
        allowedHosts = setOf("downloads.example.org"),
        title = "Example movie",
        quality = "1080p",
        sizeBytes = 1000,
        fileName = "movie.mp4",
        mimeType = "video/mp4",
        grant = "signed-capability",
        expiresAtEpochMs = expiry,
        sourceExpiresAtEpochMs = expiry
    )

    @Test
    fun onlyUnexpiredNonEmptyCapabilitiesAreValid() {
        assertTrue(grant(2_000L).isValidNow(1_000L))
        assertFalse(grant(1_000L).isValidNow(1_000L))
        assertFalse(grant(999L).isValidNow(1_000L))
        assertFalse(grant(2_000L).copy(grant = "").isValidNow(1_000L))
    }

    @Test
    fun releaseOptionsKeepQualityAndSizeMetadata() {
        val option = OfflineReleaseOption("release-1080p", "1080p", 4_200_000_000L, "magnet")
        assertTrue(option.quality == "1080p")
        assertTrue(option.sizeBytes > 4_000_000_000L)
        assertTrue(option.sourceType == "magnet")
    }
}
