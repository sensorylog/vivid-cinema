package com.vividcinema.app.data.download

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TorrentReleaseMatcherTest {
    private val seriesTitle = "The War Between the Land and the Sea"

    @Test
    fun seriesLevelSearchMatchesEpisodesAndSeasonPacksWithoutRequiringSeasonSelection() {
        assertTrue(
            matchesNativeTorrentRelease(
                title = seriesTitle,
                mediaType = "tv",
                resultTitle = "The.War.Between.the.Land.and.the.Sea.S01E01.1080p.WEB-DL"
            )
        )
        assertTrue(
            matchesNativeTorrentRelease(
                title = seriesTitle,
                mediaType = "tv",
                resultTitle = "The War Between the Land and the Sea Season 1 Complete 1080p"
            )
        )
    }

    @Test
    fun selectedSeasonAndEpisodeRemainStrict() {
        val episode = "The.War.Between.the.Land.and.the.Sea.S01E01.1080p.WEB-DL"
        assertTrue(matchesNativeTorrentRelease(seriesTitle, "tv", episode, season = 1, episode = 1))
        assertFalse(matchesNativeTorrentRelease(seriesTitle, "tv", episode, season = 2))
        assertFalse(matchesNativeTorrentRelease(seriesTitle, "tv", episode, season = 1, episode = 2))
    }

    @Test
    fun exactTvTitleAndEpisodeCanMatchUnlistedFansubGroups() {
        assertTrue(
            matchesNativeTorrentRelease(
                title = "Jujutsu Kaisen",
                mediaType = "tv",
                resultTitle = "[IndependentGroup] Jujutsu Kaisen S01E01 1080p WEB-DL",
                season = 1,
                episode = 1
            )
        )
    }

    @Test
    fun movieSearchStillMatchesTitleAndYear() {
        assertTrue(
            matchesNativeTorrentRelease(
                title = "Dune",
                mediaType = "movie",
                resultTitle = "Dune.2021.1080p.WEB-DL",
                year = "2021"
            )
        )
        assertFalse(
            matchesNativeTorrentRelease(
                title = "Dune",
                mediaType = "movie",
                resultTitle = "Dune Part Two 2024 1080p",
                year = "2021"
            )
        )
    }

    @Test
    fun movieMatcherHandlesIndexersThatDropLeadingArticles() {
        assertTrue(
            matchesNativeTorrentRelease(
                title = "The Odyssey",
                mediaType = "movie",
                resultTitle = "Odyssey.2026.1080p.WEB-DL"
            )
        )
        assertTrue(
            matchesNativeTorrentRelease(
                title = "The Odyssey",
                mediaType = "movie",
                resultTitle = "The.Odyssey.2026.2160p.WEB-DL"
            )
        )
        assertTrue(
            matchesNativeTorrentRelease(
                title = "A Man Called Otto",
                mediaType = "movie",
                resultTitle = "Man.Called.Otto.2022.1080p.BluRay"
            )
        )
    }

    @Test
    fun exactImdbIdentityCanMatchAlternateProviderDisplayTitles() {
        assertTrue(
            matchesNativeTorrentRelease(
                title = "The Odyssey",
                mediaType = "movie",
                resultTitle = "L Odyssee 2026 1080p WEB-DL",
                expectedImdbId = "tt1234567",
                resultImdbId = "tt1234567"
            )
        )
        assertFalse(
            matchesNativeTorrentRelease(
                title = "The Odyssey",
                mediaType = "movie",
                resultTitle = "L Odyssee 2026 1080p WEB-DL",
                expectedImdbId = "tt1234567",
                resultImdbId = "tt7654321"
            )
        )
    }

    @Test
    fun breakingBadEpisodeReleaseMatchesTheSelectedSeasonAndEpisode() {
        assertTrue(
            matchesNativeTorrentRelease(
                title = "Breaking Bad",
                mediaType = "tv",
                resultTitle = "Breaking Bad S03E12 Half Measures HDTV XviD-FQM [eztv]",
                season = 3,
                episode = 12
            )
        )
        assertFalse(
            matchesNativeTorrentRelease(
                title = "Breaking Bad",
                mediaType = "tv",
                resultTitle = "Breaking Bad S03E11 Mandala HDTV",
                season = 3,
                episode = 12
            )
        )
    }

    @Test
    fun unrelatedAndPromotionalResultsAreRejected() {
        assertFalse(
            matchesNativeTorrentRelease(
                title = seriesTitle,
                mediaType = "tv",
                resultTitle = "The War Between the Land and the Sea Fan Edit 1080p"
            )
        )
        assertFalse(
            matchesNativeTorrentRelease(
                title = seriesTitle,
                mediaType = "tv",
                resultTitle = "A Different Ocean Series S01E01 1080p"
            )
        )
    }
}
