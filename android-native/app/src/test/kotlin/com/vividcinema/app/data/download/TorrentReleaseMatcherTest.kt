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
