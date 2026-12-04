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

    @Test
    fun adaptiveMimeTypeUsesTheRevalidatedProviderSource() {
        assertTrue(adaptiveManifestMimeType("hls") == "application/vnd.apple.mpegurl")
        assertTrue(adaptiveManifestMimeType("dash") == "application/dash+xml")
        assertFalse(runCatching { adaptiveManifestMimeType("https") }.isSuccess)
    }

    @Test
    fun privateOfflineStorageIsIsolatedByProfile() {
        val first = offlineProfileStorageKey("profile-one")
        val second = offlineProfileStorageKey("profile-two")
        assertTrue(first.matches(Regex("[a-f0-9]{32}")))
        assertTrue(second.matches(Regex("[a-f0-9]{32}")))
        assertFalse(first == second)
        assertTrue(first == offlineProfileStorageKey("profile-one"))
        assertFalse(runCatching { offlineProfileStorageKey("") }.isSuccess)
    }

    @Test
    fun adaptiveDownloadIdentityAndCacheAreScopedToProfileAndJob() {
        val manifest = "https://media.example.test/vod/master.m3u8"
        val first = adaptiveDownloadId("profile-one", "title", "release", manifest)
        val otherProfile = adaptiveDownloadId("profile-two", "title", "release", manifest)
        val otherRelease = adaptiveDownloadId("profile-one", "title", "release-2", manifest)
        assertFalse(first == otherProfile)
        assertFalse(first == otherRelease)
        assertTrue(first == adaptiveDownloadId("profile-one", "title", "release", manifest))
        val firstKey = adaptiveCacheKey("profile-one", first, "segment-1")
        assertFalse(firstKey == adaptiveCacheKey("profile-two", otherProfile, "segment-1"))
        assertFalse(firstKey == adaptiveCacheKey("profile-one", "another-download", "segment-1"))
    }
}
