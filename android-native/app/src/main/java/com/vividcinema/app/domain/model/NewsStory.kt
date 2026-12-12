package com.vividcinema.app.domain.model

data class NewsStory(
    val id: String,
    val headline: String,
    val publisher: String,
    val sourceUrl: String,
    val publishedAt: String,
    val category: String,
    val summary: String,
    val imageUrl: String?
)
