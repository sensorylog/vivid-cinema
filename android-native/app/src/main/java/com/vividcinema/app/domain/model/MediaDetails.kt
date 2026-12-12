package com.vividcinema.app.domain.model

data class MediaDetails(
    val tagline: String = "",
    val genres: List<String> = emptyList(),
    val runtimeMinutes: Int? = null,
    val cast: List<String> = emptyList(),
    val trailerUrl: String? = null,
    val streamingProviders: List<String> = emptyList()
)
