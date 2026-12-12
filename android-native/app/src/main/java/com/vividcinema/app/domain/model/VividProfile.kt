package com.vividcinema.app.domain.model

data class VividProfile(
    val id: String,
    val name: String,
    val avatarId: String,
    val isKids: Boolean,
    val hasPin: Boolean
)
