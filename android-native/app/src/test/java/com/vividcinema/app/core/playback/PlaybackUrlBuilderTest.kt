package com.vividcinema.app.core.playback

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackUrlBuilderTest {
    @Test fun playerOneDefaultsToBingeApi() {
        assertEquals(
            "https://bingeapi.st/embed/movie/550?theme=dark&color=e50914&title=0&episodes=0&next=0&autonext=0&autoplay=1&right_click=0",
            PlaybackUrlBuilder.build(550, "movie")
        )
    }

    @Test fun watchRoomGuestCanLoadBingeApiPaused() {
        assertEquals(
            "https://bingeapi.st/embed/movie/550?theme=dark&color=e50914&title=0&episodes=0&next=0&autonext=0&autoplay=0&right_click=0",
            PlaybackUrlBuilder.build(550, "movie", autoplay = false)
        )
    }

    @Test fun embedWaveRemainsTheOnlyPlayerOneAlternate() {
        assertEquals(
            "https://embedwave.cc/embed/tv/1399/2/7?autoplay=true",
            PlaybackUrlBuilder.build(1399, "tv", season = 2, episode = 7, playerOneSource = "embedwave")
        )
    }

    @Test fun animeAlwaysUsesItsDedicatedProvider() {
        assertEquals(
            "https://vaplayer.ru/embed/tv/20/3/4?autoplay=1&controls=1&overlay=1",
            PlaybackUrlBuilder.build(20, "tv", 3, 4, isAnime = true, playerTwo = true, playerTwoServer = "vidlink")
        )
    }

    @Test fun watchRoomPlayerTwoCineSrcLoadsPausedForGuests() {
        assertEquals(
            "https://cinesrc.st/embed/movie/550?autoplay=false&prioritize=true&lastserver=wave",
            PlaybackUrlBuilder.build(550, "movie", playerTwo = true, playerTwoServer = "cinesrc", autoplay = false)
        )
    }

    @Test fun playerTwoCineSrcPreservesTvEpisodeAndAutoplay() {
        assertEquals(
            "https://cinesrc.st/embed/tv/1399?s=2&e=7&autoplay=true&autonext=true&prioritize=true&lastserver=wave",
            PlaybackUrlBuilder.build(1399, "tv", season = 2, episode = 7, playerTwo = true, playerTwoServer = "cinesrc")
        )
    }

    @Test fun playerTwoVidLinkRouteIsPreserved() {
        assertEquals(
            "https://vidlink.pro/tv/1399/1/5?title=true&poster=true&autoplay=true&nextbutton=true",
            PlaybackUrlBuilder.build(1399, "tv", episode = 5, playerTwo = true, playerTwoServer = "vidlink")
        )
    }

    @Test fun episodeAndSeasonInputsAreBounded() {
        assertEquals(
            "https://moviesapi.to/tv/1399-100-10000",
            PlaybackUrlBuilder.build(1399, "tv", season = 999, episode = 99999, playerTwo = true)
        )
    }

    @Test fun invalidTmdbIdDoesNotCreateAProviderUrl() {
        assertNull(PlaybackUrlBuilder.build(0, "movie"))
        assertNull(PlaybackUrlBuilder.build(null, "tv"))
    }

    @Test fun specialTitleRetainsExistingPlayerTwoRestrictions() {
        val servers = PlaybackUrlBuilder.playerTwoServers(1477104).map { it.first }
        assertTrue("cinesrc" !in servers)
        assertTrue("vidfast" !in servers)
        assertEquals(listOf("moviesapi", "vidsrc-embed", "vidlink"), servers)
    }

    @Test fun otherTitlesKeepAllFivePlayerTwoServers() {
        assertEquals(5, PlaybackUrlBuilder.playerTwoServers(550).size)
    }
}
