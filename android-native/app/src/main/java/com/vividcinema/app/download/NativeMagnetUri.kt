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

    fun withFallbackTrackers(value: String, suppliedWebSeeds: List<String> = emptyList()): String {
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
        val decodedParameters = decodedQuery.split('&').mapNotNull { parameter ->
            val key = parameter.substringBefore('=', "")
            val value = parameter.substringAfter('=', "")
            if (key.isBlank()) null else key.lowercase() to value
        }
        val existingWebSeeds = decodedParameters.filter { it.first == "ws" }.map { it.second }
        val acceptedWebSeeds = suppliedWebSeeds.mapNotNull(::validatedWebSeed)
            .filterNot { seed -> existingWebSeeds.any { it.equals(seed, ignoreCase = true) } }
            .distinct()
            .take(8)
        if (missing.isEmpty() && acceptedWebSeeds.isEmpty()) return magnet

        val additions = buildList {
            missing.forEach { tracker ->
                add("tr=" + URLEncoder.encode(tracker, StandardCharsets.UTF_8.name()).replace("+", "%20"))
            }
            acceptedWebSeeds.forEach { seed ->
                add("ws=" + URLEncoder.encode(seed, StandardCharsets.UTF_8.name()).replace("+", "%20"))
            }
        }.joinToString("&")
        return magnet + if (query.isEmpty()) additions else "&$additions
    }

    private fun validatedWebSeed(value: String): String? = runCatching {
        val uri = java.net.URI(value.trim())
        val host = uri.host?.lowercase() ?: return null
        if (uri.scheme != "https" || uri.userInfo != null || uri.fragment != null ||
            host == "localhost" || host.endsWith(".local") ||
            host.startsWith("127.") || host.startsWith("10.") ||
            host.startsWith("192.168.") || host.startsWith("169.254.") ||
            Regex("^172\\.(1[6-9]|2[0-9]|3[01])\\.").containsMatchIn(host) ||
            host.startsWith("[")) return null
        uri.toASCIIString()
    }.getOrNull()

    fun trackerCount(value: String): Int {
        val query = value.substringAfter('?', "")
        return Regex("(?:^|&)tr=").findAll(query).count()
    }

    fun webSeedCount(value: String): Int {
        val query = value.substringAfter('?', "")
        return Regex("(?:^|&)ws=").findAll(query).count()
    }
}
