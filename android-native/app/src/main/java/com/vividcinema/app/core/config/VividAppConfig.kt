package com.vividcinema.app.core.config

import com.vividcinema.app.BuildConfig

object VividAppConfig {
    const val APPLICATION_ID = "com.vividcinema.app"
    const val CANONICAL_WEB_ORIGIN = "https://vivid-cinema.pages.dev"
    const val ANDROID_TARGET_API = 36
    const val DOWNLOAD_ENGINE_ENABLED = false
    const val TMDB_API_KEY = "6a46c44a2b36f3b6c206e5f19cafa558"
    const val FIREBASE_PROJECT_ID = "vivid-cinema"
    const val FIREBASE_STORAGE_BUCKET = "vivid-cinema.firebasestorage.app"
    const val GOOGLE_WEB_CLIENT_ID = "1016345599146-82jseke8f9ainab0nnu8jtifr8gderfo.apps.googleusercontent.com"
    val FIREBASE_API_KEY: String = BuildConfig.FIREBASE_API_KEY
    val FIREBASE_APP_ID: String = BuildConfig.FIREBASE_APP_ID
}
