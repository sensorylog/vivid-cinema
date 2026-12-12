package com.vividcinema.app.core.playback

/**
 * Builds provider URLs in one place so player routing can be tested without an Android UI.
 * Provider selection is intentionally kept identical to the existing Vivid server layout.
 */
object PlaybackUrlBuilder {
    fun build(
        tmdbId: Int?,
        mediaType: String,
        season: Int = 1,
        episode: Int = 1,
        isAnime: Boolean = false,
        playerTwo: Boolean = false,
        playerOneSource: String = "bingeapi",
        playerTwoServer: String = "moviesapi",
        autoplay: Boolean = true
    ): String? {
        val id = tmdbId?.takeIf { it > 0 }?.toString() ?: return null
        val type = if (mediaType == "tv") "tv" else "movie"
        val safeSeason = season.coerceIn(1, 100)
        val safeEpisode = episode.coerceIn(1, 10000)
        val path = if (type == "tv") "/embed/tv/$id/$safeSeason/$safeEpisode" else "/embed/movie/$id"

        if (isAnime) {
            return if (type == "tv") {
                "https://vaplayer.ru/embed/tv/$id/$safeSeason/$safeEpisode?autoplay=1&controls=1&overlay=1"
            } else {
                "https://vaplayer.ru/embed/movie/$id?autoplay=1&controls=1&overlay=1"
            }
        }

        if (!playerTwo) {
            return if (playerOneSource == "embedwave") {
                "https://embedwave.cc$path?autoplay=true"
            } else {
                "https://bingeapi.st$path?theme=dark&color=e50914&title=0&episodes=0&next=0&autonext=0&autoplay=${if (autoplay) 1 else 0}&right_click=0"
            }
        }

        return when (playerTwoServer) {
            "moviesapi" -> if (type == "tv") "https://moviesapi.to/tv/$id-$safeSeason-$safeEpisode" else "https://moviesapi.to/movie/$id"
            "vidsrc-embed" -> if (type == "tv") "https://vidsrc-embed.ru/embed/tv?tmdb=$id&season=$safeSeason&episode=$safeEpisode&autoplay=1" else "https://vidsrc-embed.ru/embed/movie?tmdb=$id&autoplay=1"
            "cinesrc" -> if (type == "tv") "https://cinesrc.st/embed/tv/$id?s=$safeSeason&e=$safeEpisode&autoplay=$autoplay&autonext=true&prioritize=true&lastserver=wave" else "https://cinesrc.st/embed/movie/$id?autoplay=$autoplay&prioritize=true&lastserver=wave"
            "vidfast" -> if (type == "tv") "https://vidfast.vc/tv/$id/$safeSeason/$safeEpisode?autoPlay=true" else "https://vidfast.vc/movie/$id?autoPlay=true"
            "vidlink" -> if (type == "tv") "https://vidlink.pro/tv/$id/$safeSeason/$safeEpisode?title=true&poster=true&autoplay=true&nextbutton=true" else "https://vidlink.pro/movie/$id?title=true&poster=true&autoplay=true"
            else -> if (type == "tv") "https://moviesapi.to/tv/$id-$safeSeason-$safeEpisode" else "https://moviesapi.to/movie/$id"
        }
    }

    fun playerTwoServers(tmdbId: Int?): List<Pair<String, String>> =
        listOf("moviesapi" to "Bard", "vidsrc-embed" to "Xayah", "cinesrc" to "Ekko", "vidfast" to "Naafiri", "vidlink" to "Ryze")
            .filterNot { tmdbId == 1477104 && it.first in setOf("cinesrc", "vidfast") }
}
