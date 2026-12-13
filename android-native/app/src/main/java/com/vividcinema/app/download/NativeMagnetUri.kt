package com.vividcinema.app.download

import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * Adds independent BitTorrent tracker routes for the native Android client.
 * Browser WebTorrent WSS trackers are preserved; native UDP/HTTPS trackers
 * are added as additional discovery paths, never as a guarantee of swarm health.
 */
internal object NativeMagnetUri {
    private val fallbackTrackers = listOf(
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://open.stealth.si:80/announce",
        "udp://tracker.torrent.eu.org:451/announce",
        "https://tracker.tamersunion.org:443/announce",
        "https://tracker.gbitt.info:443/announce"
    )

    fun withFallbackTrackers(value: String): String {
        val magnet = value.trim()
        require(magnet.startsWith("magnet:?", ignoreCase = true)) {
            "This release does not contain a valid magnet link."
        }
        require(Regex("xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})", RegexOption.IGNORE_CASE)
            .containsMatchIn(magnet)) {
            "This release has an invalid or unsupported BitTorrent info hash."
        }

        val queryStart = magnet.indexOf('?')
        val query = magnet.substring(queryStart + 1)
        val decodedQuery = runCatching {
            URLDecoder.decode(query, StandardCharsets.UTF_8.name())
        }.getOrDefault(query)
        val missing = fallbackTrackers.filterNot { tracker ->
            decodedQuery.contains(tracker, ignoreCase = true)
        }
        if (missing.isEmpty()) return magnet

        val additions = missing.joinToString("&") { tracker ->
            "tr=" + URLEncoder.encode(tracker, StandardCharsets.UTF_8.name()).replace("+", "%20")
        }
        return magnet + if (query.isEmpty()) additions else "&$additions"
    }

    fun trackerCount(value: String): Int {
        val query = value.substringAfter('?', "")
        return Regex("(?:^|&)tr=").findAll(query).count()
    }
}
