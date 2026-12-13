package com.vividcinema.app.download

data class OfflineEpisodeOrder(val season: Int, val episode: Int) : Comparable<OfflineEpisodeOrder> {
    override fun compareTo(other: OfflineEpisodeOrder): Int =
        compareValuesBy(this, other, OfflineEpisodeOrder::season, OfflineEpisodeOrder::episode)

    companion object {
        private val standard = Regex("""\bS(?:EASON)?\s*(\d{1,2})\s*[-.]?\s*E(?:P(?:ISODE)?)?\s*(\d{1,3})\b""", RegexOption.IGNORE_CASE)
        private val expanded = Regex("""\bSEASON\s*(\d{1,2})\D+EPISODE\s*(\d{1,3})\b""", RegexOption.IGNORE_CASE)
        fun parse(label: String): OfflineEpisodeOrder? {
            val match = standard.find(label) ?: expanded.find(label) ?: return null
            val season = match.groupValues[1].toIntOrNull() ?: return null
            val episode = match.groupValues[2].toIntOrNull() ?: return null
            return OfflineEpisodeOrder(season, episode)
        }
    }
}
