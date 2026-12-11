package com.vividcinema.app.data.download

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineDownloadGrantTest {
    private fun grant(expiry: Long) = OfflineDownloadGrant(
        contentId = "movie:550",
        releaseId = "release-1080p",
        profileId = "profile-one",
        providerId = "approved-provider",
        sourceType = "https",
        sourceUrl = "https://downloads.example.org/movie.mp4",
        allowedHosts = setOf("downloads.example.org"),
        title = "Example movie",
        quality = "1080p",
        sizeBytes = 1_000_000L,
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
    fun adaptiveManifestMimeTypesMatchMedia3Formats() {
        assertEquals("application/vnd.apple.mpegurl", adaptiveManifestMimeType("hls"))
        assertEquals("application/dash+xml", adaptiveManifestMimeType("dash"))
        assertFalse(runCatching { adaptiveManifestMimeType("magnet") }.isSuccess)
    }

    @Test
    fun seasonAndEpisodeContentIdsAreCanonicalAndValidated() {
        assertEquals("tv:1399:s1", offlineSeasonContentId(1399L, 1))
        assertEquals("tv:1399:s0", offlineSeasonContentId(1399L, 0))
        assertEquals("tv:1399:s1:e2", offlineEpisodeContentId(1399L, 1, 2))
        assertFalse(runCatching { offlineSeasonContentId(0L, 1) }.isSuccess)
        assertFalse(runCatching { offlineSeasonContentId(1399L, 1000) }.isSuccess)
        assertFalse(runCatching { offlineEpisodeContentId(1399L, 1, 0) }.isSuccess)
    }

    @Test
    fun optionalProviderChecksumIsValidatedAndNormalized() {
        val checksum = "A".repeat(64)
        assertEquals(null, parseOptionalSha256(null))
        assertEquals(null, parseOptionalSha256(""))
        assertEquals(checksum.lowercase(), parseOptionalSha256(checksum))
        assertFalse(runCatching { parseOptionalSha256("not-a-checksum") }.isSuccess)
    }
}
