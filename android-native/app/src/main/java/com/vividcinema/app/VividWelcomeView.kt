package com.vividcinema.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import coil.ImageLoader
import coil.request.ImageRequest
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * Native first-launch welcome. It is a separate Activity view, never injected
 * into the website DOM, so the homepage cannot scroll underneath it.
 */
class VividWelcomeView(
    context: Context,
    onSignIn: () -> Unit,
    onCreateAccount: () -> Unit,
    onGuest: () -> Unit
) : FrameLayout(context) {

    init {
        setBackgroundColor(Color.rgb(7, 8, 13))
        addView(Backdrop(context), LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(26), dp(34), dp(26), dp(28))
        }
        val brand = TextView(context).apply {
            text = "VIVID CINEMA"
            textSize = 17f
            letterSpacing = .16f
            setTextColor(Color.WHITE)
            typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
        }
        content.addView(brand, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(34)))

        val spacer = View(context)
        content.addView(spacer, LinearLayout.LayoutParams(1, 0, 1f))

        val kicker = TextView(context).apply {
            text = "WELCOME TO VIVID"
            textSize = 11f
            letterSpacing = .22f
            setTextColor(Color.rgb(255, 104, 126))
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
        }
        content.addView(kicker, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(24)))

        val heading = TextView(context).apply {
            text = "Your next\nfavourite story."
            textSize = 38f
            setTextColor(Color.WHITE)
            typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
            setLineSpacing(0f, .98f)
        }
        content.addView(heading, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val description = TextView(context).apply {
            text = "A world of movies and series is waiting. Sign in, create an account, or jump straight in as a guest."
            textSize = 15f
            setTextColor(Color.rgb(201, 202, 211))
            setLineSpacing(dp(3).toFloat(), 1f)
        }
        val descParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
        descParams.topMargin = dp(14)
        content.addView(description, descParams)

        val actions = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        val primary = actionButton("Sign in", true, onSignIn)
        val create = actionButton("Create account", false, onCreateAccount)
        val guest = actionButton("Continue as Guest", false, onGuest)
        actions.addView(primary, buttonParams())
        actions.addView(create, buttonParams())
        actions.addView(guest, buttonParams())
        val actionParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
        actionParams.topMargin = dp(24)
        content.addView(actions, actionParams)

        val footer = TextView(context).apply {
            text = "YOUR CINEMA. YOUR WAY."
            textSize = 10f
            letterSpacing = .18f
            gravity = Gravity.CENTER
            setTextColor(Color.rgb(126, 128, 140))
        }
        val footerParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(34))
        footerParams.topMargin = dp(14)
        content.addView(footer, footerParams)

        addView(content, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    private fun actionButton(label: String, primary: Boolean, click: () -> Unit) =
        Button(context).apply {
            text = label
            isAllCaps = false
            textSize = 15f
            typeface = Typeface.create("sans-serif", Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = dp(13).toFloat()
                setColor(if (primary) Color.rgb(220, 24, 55) else Color.argb(224, 31, 33, 43))
                if (!primary) setStroke(dp(1), Color.rgb(75, 77, 91))
            }
            setOnClickListener { click() }
        }

    private fun buttonParams() = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(52)).apply {
        bottomMargin = dp(9)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private class Backdrop(context: Context) : FrameLayout(context) {
        private val imageLoader = ImageLoader(context)
        private val http = OkHttpClient()
        private val density = resources.displayMetrics.density
        private val tmdbKey = "6a46c44a2b36f3b6c206e5f19cafa558"

        init {
            setBackgroundColor(Color.rgb(7, 8, 13))
            loadRealMovieArtwork()
        }

        private fun loadRealMovieArtwork() {
            Thread {
                val images = runCatching {
                    val request = Request.Builder()
                        .url("https://api.themoviedb.org/3/trending/all/week?api_key=$tmdbKey&language=en-US")
                        .header("Accept", "application/json")
                        .build()
                    http.newCall(request).execute().use { response ->
                        check(response.isSuccessful) { "Movie artwork request failed: ${response.code}" }
                        val results = JSONObject(response.body?.string().orEmpty()).optJSONArray("results")
                            ?: return@use emptyList<String>()
                        (0 until results.length()).mapNotNull { index ->
                            val item = results.optJSONObject(index) ?: return@mapNotNull null
                            val path = item.optString("backdrop_path").takeIf { it.startsWith("/") }
                                ?: item.optString("poster_path").takeIf { it.startsWith("/") }
                            path?.let { "https://image.tmdb.org/t/p/w780$it" }
                        }.distinct().take(8)
                    }
                }.getOrElse { emptyList() }
                post {
                    if (images.isNotEmpty()) showMovieCards(images)
                    else showArtworkFallback()
                }
            }.apply { name = "VividWelcomeArtwork"; isDaemon = true }.start()
        }

        private fun showMovieCards(images: List<String>) {
            val screenWidth = resources.displayMetrics.widthPixels
            val screenHeight = resources.displayMetrics.heightPixels
            val cardWidth = (screenWidth * .88f).toInt()
            val cardHeight = (screenHeight * 1.04f).toInt()
            val placements = listOf(
                Triple(0, -screenWidth * .34f, -10f),
                Triple(1, screenWidth * .34f, 11f),
                Triple(2, 0f, 2f)
            )
            placements.forEachIndexed { order, (index, offset, angle) ->
                val url = images.getOrNull(index) ?: return@forEachIndexed
                val card = FrameLayout(context).apply {
                    background = GradientDrawable().apply {
                        cornerRadius = 18f * density
                        setColor(Color.rgb(22, 24, 32))
                        setStroke((1f * density).toInt(), 0x66FFFFFF)
                    }
                    clipToOutline = true
                    rotation = angle
                    translationX = offset
                    elevation = (order + 1) * 5f * density
                }
                val image = ImageView(context).apply {
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    contentDescription = "Featured Vivid Cinema artwork"
                }
                card.addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
                addView(card, LayoutParams(cardWidth, cardHeight, Gravity.CENTER))
                imageLoader.enqueue(
                    ImageRequest.Builder(context)
                        .data(url)
                        .crossfade(250)
                        .target(image)
                        .build()
                )
            }
            addScrim()
        }

        private fun showArtworkFallback() {
            setBackgroundColor(Color.rgb(12, 13, 22))
            addScrim()
        }

        private fun addScrim() {
            val scrim = View(context).apply {
                background = GradientDrawable(
                    GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(
                        Color.argb(95, 4, 5, 9),
                        Color.argb(20, 4, 5, 9),
                        Color.argb(130, 4, 5, 9),
                        Color.argb(245, 7, 8, 13)
                    )
                )
                isClickable = false
            }
            addView(scrim, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        }
    }
}\n