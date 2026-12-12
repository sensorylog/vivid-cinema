package com.vividcinema.app.core.network

import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** Shared transport foundation; feature API contracts are introduced in Phase 2. */
object VividHttpClient {
    val client: OkHttpClient by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(25, TimeUnit.SECONDS)
            .callTimeout(35, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }
}
