package com.vividcinema.app.data.download

private val RELEASE_PREFIXES = setOf(
    "yts", "mx", "rarbg", "1337x", "eztv", "ettv", "torrent", "download",
    "www", "galaxy", "evo", "ntb", "ctrlhd",
    "subsplease", "erai", "raws", "horriblesubs", "commie", "judas", "asw", "ember",
    "seadex", "nyaa", "anidex", "kaleido", "gg", "damedesuyo", "neohevc", "lostyears"
)
private val NON_FEATURE_MARKERS = Regex(
    """\b(?:fan[\s._-]*edit|fanmade|parody|trailer|teaser|sample|clip|workprint)\b""",
    RegexOption.IGNORE_CASE
)

private fun releaseWords(value: String): List<String> = java.text.Normalizer
    .normalize(value, java.text.Normalizer.Form.NFKD)
    .replace(Regex("\\p{M}+"), "")
    .lowercase()
    .replace(Regex("[^a-z0-9]+"), " ")
    .trim()
    .split(Regex("\\s+"))
    .filter { it.isNotBlank() }

/** Mirrors the Windows release matcher: require an exact title/year or series/episode identity. */
internal fun matchesNativeTorrentRelease(
    title: String,
    mediaType: String,
    resultTitle: String,
    year: String? = null,
    season: Int? = null,
    episode: Int? = null,
    expectedImdbId: String? = null,
    resultImdbId: String? = null
): Boolean {
    if (title.isBlank() || resultTitle.isBlank() || NON_FEATURE_MARKERS.containsMatchIn(resultTitle)) return false
    // Prefer a provider-supplied exact IMDb identity when available. Some
    // indexers use alternate display titles or omit leading articles entirely.
    if (!expectedImdbId.isNullOrBlank() &&
        expectedImdbId.matches(Regex("tt\\d+")) &&
        resultImdbId.equals(expectedImdbId, ignoreCase = true)
    ) return true
    // Leading articles are inconsistently retained by indexers (for example,
    // "The Odyssey" may be indexed as either "The Odyssey" or "Odyssey").
    // Ignore articles on both sides before requiring an exact title-token run.
    val articles = setOf("the", "a", "an")
    val titleTokens = releaseWords(title).filterNot { it in articles }
    val releaseTokens = releaseWords(resultTitle).filterNot { it in articles }
    if (titleTokens.isEmpty() || titleTokens.size > releaseTokens.size) return false
    val titleStart = (0..(releaseTokens.size - titleTokens.size)).firstOrNull { index ->
        titleTokens.indices.all { offset -> releaseTokens[index + offset] == titleTokens[offset] }
    } ?: return false
    val end = titleStart + titleTokens.size
    // TV/anime release groups commonly prefix the exact series title. The
    // exact title-token run plus the selected season/episode is the identity
    // check; requiring a hard-coded uploader allowlist rejected valid releases.
    if (mediaType == "tv") {
        // A series-level title-page download has no selected season yet. Keep
        // matching exact series-title releases (including complete-series and
        // season packs) instead of rejecting every TV result before the user
        // has a chance to choose a quality. Season/episode downloads remain
        // strict once the user has selected those dimensions.
        if (season == null) return episode == null
        if (season < 0) return false
        val text = resultTitle.lowercase()
        val s = season.toString().padStart(2, '0')
        if (episode == null) {
            return Regex("""\bs${s}(?:e\d{2})?\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
                Regex("""\b${season}x(?:\d{2})?\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
                Regex("""\bseason[\s._-]*0?${season}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
                Regex("""\b${season}(?:st|nd|rd|th)[\s._-]*season\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)
        }
        if (episode < 0) return false
        val e = episode.toString().padStart(2, '0')
        val standardEpisode = Regex("""\bs${s}e${e}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
            Regex("""\b${season}x${e}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)
        // Anime releases commonly use "Series Title - 01" instead of S01E01.
        val animeEpisodeNumber = Regex(
            """(?:^|[\s._-])0?${episode}(?:[\s._-]|\(|$)""",
            RegexOption.IGNORE_CASE
        ).containsMatchIn(text)
        val animeSeasonLabel = Regex(
            """(?i)(?:s0?${season}\b|season[\s._-]*0?${season}\b|${season}(?:st|nd|rd|th)[\s._-]*season)"""
        ).containsMatchIn(text)
        val animeEpisode = animeEpisodeNumber && (season == 1 || animeSeasonLabel)
        return standardEpisode || animeEpisode
    }
    if (mediaType != "movie") return false
    if (releaseTokens.take(titleStart).any { it !in RELEASE_PREFIXES && it != year }) return false
    if (year.isNullOrBlank()) return true
    if (!year.matches(Regex("(19|20)\\d{2}"))) return false
    val years = releaseTokens.mapIndexedNotNull { index, word ->
        if ((index < titleStart || index >= end) && word.matches(Regex("(19|20)\\d{2}"))) word else null
    }
    if (year !in years || years.any { it != year }) return false
    val yearAfterTitle = releaseTokens.indices.firstOrNull { it >= end && releaseTokens[it] == year } ?: -1
    if (yearAfterTitle >= 0 && yearAfterTitle != end) return false
    if (releaseTokens.take(titleStart).any { it != year && it !in RELEASE_PREFIXES }) return false
    return true
}
