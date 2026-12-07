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

    @Test
    fun byteRangeResponsesMustMatchOffsetAndLength() {
        val range = parseDownloadByteRange("bytes 1024-2047/4096")
        assertTrue(range != null && range.start == 1024L && range.end == 2047L && range.total == 4096L)
        assertTrue(runCatching { requireValidDownloadByteRange("bytes 1024-2047/4096", 1024L, 1024L) }.isSuccess)
        assertFalse(runCatching { requireValidDownloadByteRange("bytes 0-1023/4096", 1024L, 1024L) }.isSuccess)
        assertFalse(runCatching { requireValidDownloadByteRange("bytes 1024-2047/4096", 1024L, 512L) }.isSuccess)
        assertFalse(parseDownloadByteRange("bytes 2048-1024/4096") != null)
        assertFalse(parseDownloadByteRange("bytes 1024-2047/1024") != null)
        assertTrue(parseDownloadByteRange("bytes 0-99/*")?.total == null)
    }

    @Test
    fun seasonAndEpisodeDownloadsUseCanonicalProviderContentIds() {
        assertTrue(offlineSeasonContentId(1399L, 1) == "tv:1399:s1")
        assertTrue(offlineSeasonContentId(1399L, 0) == "tv:1399:s0")
        assertTrue(offlineEpisodeContentId(1399L, 1, 2) == "tv:1399:s1:e2")
        assertFalse(runCatching { offlineSeasonContentId(0L, 1) }.isSuccess)
        assertFalse(runCatching { offlineSeasonContentId(1399L, 1000) }.isSuccess)
        assertFalse(runCatching { offlineEpisodeContentId(1399L, 1, 0) }.isSuccess)
    }

    @Test
    fun nativeReleaseMatcherMirrorsWindowsTitleAndEpisodeIdentityRules() {
        assertTrue(matchesNativeTorrentRelease("The Odyssey", "movie", "YTS.MX.The.Odyssey.2026.1080p", "2026"))
        assertFalse(matchesNativeTorrentRelease("The Odyssey", "movie", "The Odyssey 1997 1080p", "2026"))
        assertFalse(matchesNativeTorrentRelease("The Odyssey", "movie", "An Odyssey of Space 2026", "2026"))
        assertFalse(matchesNativeTorrentRelease("The Odyssey", "movie", "The Odyssey Fan Edit 2026", "2026"))
        assertTrue(matchesNativeTorrentRelease("Game of Thrones", "tv", "Game.of.Thrones.S01E05.1080p", season = 1, episode = 5))
        assertTrue(matchesNativeTorrentRelease("Game of Thrones", "tv", "Game.of.Thrones.1x05.1080p", season = 1, episode = 5))
        assertFalse(matchesNativeTorrentRelease("Game of Thrones", "tv", "Game.of.Thrones.S01E06.1080p", season = 1, episode = 5))
        assertFalse(matchesNativeTorrentRelease("Another Game of Thrones", "tv", "Game.of.Thrones.S01E05.1080p", season = 1, episode = 5))
    }

    @Test
    fun nativeTorrentAddsWindowsFallbackTrackersWithoutDroppingMagnetTrackers() {
        val magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Example&tr=udp%3A%2F%2Fexisting.example%3A80"
        val enriched = NativeTorrentEngine.addFallbackTrackers(magnet)
        assertTrue(enriched.startsWith(magnet))
        assertTrue(enriched.contains("tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce"))
        assertTrue(enriched.contains("tr=http%3A%2F%2Ftracker2.dler.org%3A80%2Fannounce"))
        assertTrue(NativeTorrentEngine.addFallbackTrackers(enriched) == enriched)
        assertFalse(runCatching { NativeTorrentEngine.addFallbackTrackers("https://example.org/file.torrent") }.isSuccess)
    }

    @Test
    fun optionalProviderChecksumIsValidatedAndNormalized() {
        val checksum = "A".repeat(64)
        assertTrue(parseOptionalSha256(null) == null)
        assertTrue(parseOptionalSha256("") == null)
        assertTrue(parseOptionalSha256(checksum) == checksum.lowercase())
        assertFalse(runCatching { parseOptionalSha256("not-a-checksum") }.isSuccess)
    }
}
