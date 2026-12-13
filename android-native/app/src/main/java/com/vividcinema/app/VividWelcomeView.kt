package com.vividcinema.app

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.LinearGradient
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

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

    private class Backdrop(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val density = resources.displayMetrics.density

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            paint.shader = LinearGradient(0f, 0f, w, h,
                intArrayOf(Color.rgb(28, 12, 24), Color.rgb(10, 12, 21), Color.rgb(5, 7, 12)),
                null, Shader.TileMode.CLAMP)
            canvas.drawRect(0f, 0f, w, h, paint)
            paint.shader = null

            // Full-bleed 3D poster/backdrop composition. Artwork fills the
            // entire display; the overlapping perspective panels extend past
            // the edges so there are no empty bands around the cards.
            drawCard(canvas, -w * .22f, -h * .08f, w * .82f, h * 1.12f, -13f,
                intArrayOf(Color.rgb(116, 35, 67), Color.rgb(34, 30, 65)), " ")
            drawCard(canvas, w * .43f, -h * .10f, w * .82f, h * 1.16f, 12f,
                intArrayOf(Color.rgb(27, 90, 111), Color.rgb(24, 30, 65)), " ")
            drawCard(canvas, w * .14f, h * .18f, w * .74f, h * .92f, 4f,
                intArrayOf(Color.rgb(129, 75, 39), Color.rgb(61, 25, 49)), " ")
            paint.shader = LinearGradient(0f, 0f, 0f, h,
                intArrayOf(Color.argb(65, 4, 5, 9), Color.argb(18, 4, 5, 9),
                    Color.argb(225, 7, 8, 13), Color.argb(250, 7, 8, 13)),
                floatArrayOf(0f, .34f, .68f, 1f), Shader.TileMode.CLAMP)
            canvas.drawRect(0f, 0f, w, h, paint)
            paint.shader = null
        }

        private fun drawCard(
            canvas: Canvas, cx: Float, cy: Float, cw: Float, ch: Float, rotation: Float,
            colors: IntArray, label: String
        ) {
            canvas.save()
            canvas.rotate(rotation, cx + cw / 2f, cy + ch / 2f)
            paint.setShadowLayer(18f * density, 0f, 9f * density, Color.BLACK)
            paint.shader = LinearGradient(cx, cy, cx + cw, cy + ch, colors, null, Shader.TileMode.CLAMP)
            val rect = RectF(cx, cy, cx + cw, cy + ch)
            canvas.drawRoundRect(rect, 15f * density, 15f * density, paint)
            paint.clearShadowLayer()
            paint.shader = null
            paint.color = Color.argb(110, 255, 255, 255)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = density
            canvas.drawRoundRect(rect, 15f * density, 15f * density, paint)
            paint.style = Paint.Style.FILL
            paint.color = Color.argb(220, 255, 255, 255)
            paint.textSize = 13f * density
            paint.typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
            canvas.drawText(label, cx + 16f * density, cy + ch - 17f * density, paint)
            canvas.restore()
        }
    }
}
