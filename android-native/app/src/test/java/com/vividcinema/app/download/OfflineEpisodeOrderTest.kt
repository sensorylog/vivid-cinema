package com.vividcinema.app.download

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineEpisodeOrderTest {
    @Test fun parsesCompactSeasonEpisodeLabels() {
        assertEquals(OfflineEpisodeOrder(1, 2), OfflineEpisodeOrder.parse("S01E02 · Half Loop"))
    }
    @Test fun parsesExpandedSeasonEpisodeLabels() {
        assertEquals(OfflineEpisodeOrder(2, 11), OfflineEpisodeOrder.parse("Season 2 Episode 11"))
    }
    @Test fun ordersEpisodesBySeasonThenEpisode() {
        assertTrue(OfflineEpisodeOrder(1, 12) > OfflineEpisodeOrder(1, 3))
        assertTrue(OfflineEpisodeOrder(2, 1) > OfflineEpisodeOrder(1, 12))
    }
    @Test fun ignoresPacksWithoutAnEpisodeCoordinate() {
        assertNull(OfflineEpisodeOrder.parse("Season 1 complete pack"))
    }
}
