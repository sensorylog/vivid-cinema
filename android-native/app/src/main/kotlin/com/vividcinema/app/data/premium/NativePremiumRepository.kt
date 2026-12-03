package com.vividcinema.app.data.premium

import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class NativePremiumPricing(val checkoutEnabled: Boolean, val checkoutMessage: String, val plans: Map<String, Double>)

data class NativeMembership(
    val active: Boolean,
    val status: String,
    val planId: String,
    val currency: String?,
    val renewalMode: String,
    val currentPeriodEnd: String?,
    val cancelAtPeriodEnd: Boolean
)

class NativePremiumRepository(
    private val auth: FirebaseAuth,
    private val appCheck: FirebaseAppCheck
) {
    suspend fun startCheckout(country: String, paymentMethod: String): String = withContext(Dispatchers.IO) {
        require(country.matches(Regex("^[A-Z]{2}$"))) { "Choose a valid country code." }
        require(paymentMethod == "card" || paymentMethod == "mobile_money") { "Choose a supported payment method." }
        val user = auth.currentUser ?: error("Sign in to subscribe to Vivid Anime Premium.")
        val idToken = user.getIdToken(false).await().token ?: error("Your Vivid sign-in needs refreshing.")
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        val connection = (URL(API_ORIGIN + "/api/anime-premium/checkout").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 20_000
            doOutput = true
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("Authorization", "Bearer " + idToken)
            setRequestProperty("X-Vivid-Client", "android-native")
            setRequestProperty("X-Firebase-AppCheck", appCheckToken)
        }
        try {
            val body = JSONObject().put("country", country).put("paymentMethod", paymentMethod)
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val response = runCatching { JSONObject(stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()) }.getOrElse { JSONObject() }
            val checkoutUrl = response.optString("authorizationUrl")
            if (status !in 200..299 || !response.optBoolean("ok", false) ||
                !checkoutUrl.startsWith("https://checkout.paystack.com/")) {
                throw IllegalStateException(response.optString("message").ifBlank { "Vivid could not start checkout." })
            }
            checkoutUrl
        } finally { connection.disconnect() }
    }

    suspend fun pricing(): NativePremiumPricing = withContext(Dispatchers.IO) {
        val connection = (URL(API_ORIGIN + "/api/anime-premium/pricing").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"; connectTimeout = 8_000; readTimeout = 10_000
            setRequestProperty("Accept", "application/json")
        }
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val root = runCatching { JSONObject(stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()) }.getOrElse { JSONObject() }
            if (status !in 200..299 || !root.optBoolean("ok", false)) throw IllegalStateException(root.optString("message").ifBlank { "Anime Premium pricing is unavailable." })
            val plansJson = root.optJSONObject("plans") ?: JSONObject()
            val plans = buildMap {
                val keys = plansJson.keys()
                while (keys.hasNext()) {
                    val currency = keys.next()
                    val amount = plansJson.optJSONObject(currency)?.optDouble("amountMajor", 0.0) ?: 0.0
                    if (amount > 0.0) put(currency, amount)
                }
            }
            NativePremiumPricing(root.optBoolean("checkoutEnabled"), root.optString("checkoutMessage"), plans)
        } finally { connection.disconnect() }
    }

    suspend fun authorizeAnimePlayback(mediaType: String, titleId: Long, season: Int = 1, episode: Int = 1): String = withContext(Dispatchers.IO) {
        require(mediaType == "movie" || mediaType == "tv") { "Choose a valid anime title." }
        require(titleId > 0) { "Choose a valid anime title." }
        require(mediaType != "tv" || (season in 1..100 && episode in 1..10000)) { "Choose a valid season and episode." }
        val user = auth.currentUser ?: error("Sign in to Vivid Anime Premium to play this title.")
        val idToken = user.getIdToken(false).await().token ?: error("Your Vivid sign-in needs refreshing.")
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        val connection = (URL(API_ORIGIN + "/api/anime-premium/playback").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 15_000
            doOutput = true
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("Authorization", "Bearer " + idToken)
            setRequestProperty("X-Vivid-Client", "android-native")
            setRequestProperty("X-Firebase-AppCheck", appCheckToken)
        }
        try {
            val body = JSONObject().put("mediaType", mediaType).put("titleId", titleId)
                .put("season", season).put("episode", episode)
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val response = runCatching { JSONObject(stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()) }.getOrElse { JSONObject() }
            val sessionId = response.optJSONObject("playback")?.optString("sessionId").orEmpty()
            if (status !in 200..299 || !response.optBoolean("ok", false) || sessionId.isBlank()) {
                throw IllegalStateException(response.optString("message").ifBlank { "Vivid could not authorize Anime Premium playback." })
            }
            sessionId
        } finally { connection.disconnect() }
    }

    suspend fun membership(): NativeMembership = withContext(Dispatchers.IO) {
        val user = auth.currentUser ?: error("Sign in to check your Vivid Premium membership.")
        val idToken = user.getIdToken(false).await().token ?: error("Your Vivid sign-in needs refreshing.")
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        val connection = (URL(API_ORIGIN + "/api/anime-premium/membership").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10_000
            readTimeout = 15_000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Authorization", "Bearer $idToken")
            setRequestProperty("X-Vivid-Client", "android-native")
            setRequestProperty("X-Firebase-AppCheck", appCheckToken)
        }
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val root = runCatching { JSONObject(body) }.getOrElse { JSONObject() }
            if (status !in 200..299 || !root.optBoolean("ok", false)) {
                throw IllegalStateException(root.optString("message").ifBlank { "Vivid Premium status is unavailable." })
            }
            val data = root.optJSONObject("membership") ?: JSONObject()
            NativeMembership(
                active = data.optBoolean("active"),
                status = data.optString("status", "inactive"),
                planId = data.optString("planId", "monthly"),
                currency = data.optString("currency").takeIf { it.isNotBlank() && it != "null" },
                renewalMode = data.optString("renewalMode", "manual"),
                currentPeriodEnd = data.optString("currentPeriodEnd").takeIf { it.isNotBlank() && it != "null" },
                cancelAtPeriodEnd = data.optBoolean("cancelAtPeriodEnd")
            )
        } finally { connection.disconnect() }
    }

    private companion object { const val API_ORIGIN = "https://vivid-cinema.pages.dev" }
}
