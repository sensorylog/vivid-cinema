package com.vividcinema.app.domain.model

data class MediaTitle(
    val id: Int,
    val mediaType: String,
    val title: String,
    val overview: String,
    val posterPath: String?,
    val backdropPath: String?,
    val releaseDate: String,
    val voteAverage: Double,
    val genreIds: List<Int> = emptyList(),
    val originalLanguage: String = ""
) {
    val year: String get() = releaseDate.take(4).ifBlank { "—" }
    val posterUrl: String? get() = posterPath?.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w500" + it }
    val backdropUrl: String? get() = backdropPath?.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w1280" + it }
}
