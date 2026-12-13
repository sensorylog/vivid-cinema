/*
 * Vivid Cinema offline player backed by the Reikai-derived Media3 cache engine.
 */
package com.vividcinema.app.download

import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import java.io.File

@UnstableApi
class VividOfflinePlayerActivity : ComponentActivity() {
    private var player: ExoPlayer? = null
    private var trackSelector: DefaultTrackSelector? = null
    private lateinit var errorView: TextView
    private lateinit var playerView: PlayerView
    private var immersive = false
    private var zoomed = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = android.graphics.Color.BLACK
        window.navigationBarColor = android.graphics.Color.BLACK
        WindowInsetsControllerCompat(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())

        val id = intent.getStringExtra(EXTRA_DOWNLOAD_ID)
        if (id.isNullOrBlank()) {
            showFatalError("This download could not be identified.")
            return
        }

        val localPath = intent.getStringExtra(EXTRA_LOCAL_FILE)
        val request = if (localPath.isNullOrBlank()) VividDownloadStore.request(this, id) else null
        if (localPath.isNullOrBlank() && request == null) {
            showFatalError("The downloaded media record could not be found.")
            return
        }

        if (request != null) {
            val stored = runCatching {
                VividDownloadStore.manager(this).downloadIndex.getDownload(id)
            }.getOrNull()
            if (stored?.state != androidx.media3.exoplayer.offline.Download.STATE_COMPLETED) {
                showFatalError("This download is not complete yet.")
                return
            }
        }

        val localFile = localPath?.let(::File)
        if (localPath != null && (localFile?.isFile != true || localFile.length() <= 0L)) {
            showFatalError("The downloaded video file is missing or empty.")
            return
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(android.graphics.Color.BLACK)
            keepScreenOn = true
        }
        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            useController = true
            controllerAutoShow = true
            controllerHideOnTouch = true
            controllerShowTimeoutMs = 5_000
            setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS)
        }
        errorView = TextView(this).apply {
            setTextColor(android.graphics.Color.WHITE)
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(24, 20, 24, 20)
            background = GradientDrawable().apply { cornerRadius = 18f; setColor(0xE6101116.toInt()); setStroke(1, 0x55FFFFFF) }
            visibility = View.GONE
        }
        root.addView(playerView)
        root.addView(
            errorView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            ).apply { leftMargin = dp(18); rightMargin = dp(18) }
        )
        root.addView(buildToolsBar(), FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        ).apply { leftMargin = dp(8); rightMargin = dp(8); topMargin = dp(8) })
        setContentView(root)

        val selector = DefaultTrackSelector(this)
        trackSelector = selector
        val renderersFactory = DefaultRenderersFactory(this).setEnableDecoderFallback(true)
        val builder = ExoPlayer.Builder(this, renderersFactory).setTrackSelector(selector)
        if (request != null) {
            builder.setMediaSourceFactory(
                DefaultMediaSourceFactory(
                    VividDownloadStore.playbackDataSourceFactory(this, request)
                )
            )
        }

        player = builder.build().also { exo ->
            exo.setSeekBackIncrementMs(10_000)
            exo.setSeekForwardIncrementMs(15_000)
            playerView.player = exo
            exo.addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) {
                    val detail = generateSequence<Throwable>(error) { it.cause }
                        .mapNotNull { it.message }
                        .firstOrNull { it.contains("decoder", true) || it.contains("codec", true) }
                        ?: error.localizedMessage
                        ?: "The media format or downloaded data may be unsupported."
                    val hevcFailure = detail.contains("hevc", true) || detail.contains("h265", true)
                    errorView.text = if (hevcFailure) {
                        "This video uses HEVC (H.265), which this device could not decode.\n\nTry another release marked H.264 / AVC, or a lower compatible quality.\n\n$detail"
                    } else "Unable to play this download.\n\n$detail"
                    errorView.visibility = View.VISIBLE
                    playerView.hideController()
                    android.util.Log.e(TAG, "Offline playback failed for $id", error)
                }

                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_READY || playbackState == Player.STATE_BUFFERING) {
                        errorView.visibility = View.GONE
                    }
                }
            })

            val mediaItem = if (request != null) {
                MediaItem.Builder()
                    .setUri(request.uri)
                    .apply { request.mimeType?.let(::setMimeType) }
                    .setStreamKeys(request.streamKeys)
                    .build()
            } else {
                MediaItem.Builder()
                    .setUri(Uri.fromFile(localFile!!))
                    .apply { mimeTypeFor(localFile)?.let(::setMimeType) }
                    .build()
            }

            exo.setMediaItem(mediaItem)
            exo.prepare()
            exo.playWhenReady = true
        }
    }

    private fun buildToolsBar(): View {
        val strip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }
        addTool(strip, "Speed 1×") { showSpeedMenu(it) }
        addTool(strip, "Audio") { showTrackDialog(C.TRACK_TYPE_AUDIO, "Audio tracks") }
        addTool(strip, "Subtitles") { showTrackDialog(C.TRACK_TYPE_TEXT, "Subtitles") }
        addTool(strip, "Aspect") {
            zoomed = !zoomed
            playerView.resizeMode = if (zoomed) AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            else AspectRatioFrameLayout.RESIZE_MODE_FIT
            it.text = if (zoomed) "Fit" else "Fill"
        }
        addTool(strip, "Fullscreen") {
            immersive = !immersive
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            if (immersive) {
                WindowCompat.setDecorFitsSystemWindows(window, false)
                controller.hide(WindowInsetsCompat.Type.systemBars())
                controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                it.text = "Exit full"
            } else {
                WindowCompat.setDecorFitsSystemWindows(window, true)
                controller.show(WindowInsetsCompat.Type.systemBars())
                it.text = "Fullscreen"
            }
        }
        return HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            clipToPadding = false
            overScrollMode = View.OVER_SCROLL_NEVER
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(0xD9151822.toInt())
                setStroke(dp(1), 0x45FFFFFF)
            }
            addView(strip, ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ))
        }
    }

    private fun addTool(parent: LinearLayout, label: String, action: (TextView) -> Unit) {
        val control = TextView(this).apply {
            text = label
            textSize = 12f
            letterSpacing = .01f
            gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setTextColor(android.graphics.Color.WHITE)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            minWidth = dp(82)
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                setColor(0xE9252935.toInt())
                setStroke(dp(1), 0x45FFFFFF)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { action(this) }
        }
        parent.addView(control, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            dp(44)
        ).apply { marginEnd = dp(6) })
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun showSpeedMenu(anchor: View) {
        val speeds = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)
        PopupMenu(this, anchor).apply {
            speeds.forEachIndexed { index, speed ->
                menu.add(0, index, index, if (speed == 1f) "Normal (1x)" else "${speed}x")
            }
            setOnMenuItemClickListener { item ->
                val speed = speeds.getOrNull(item.itemId) ?: 1f
                player?.setPlaybackSpeed(speed)
                true
            }
            show()
        }
    }

    private fun showTrackDialog(trackType: Int, title: String) {
        val currentPlayer = player ?: return
        runCatching {
            TrackSelectionDialogBuilder(this, title, currentPlayer, trackType)
                .setAllowAdaptiveSelections(true)
                .build()
                .show()
        }.onFailure {
            android.util.Log.w(TAG, "Could not open $title selector", it)
        }
    }

    private fun mimeTypeFor(file: File): String? = when (file.extension.lowercase()) {
        "mp4", "m4v", "m4a" -> MimeTypes.VIDEO_MP4
        "webm" -> MimeTypes.VIDEO_WEBM
        "mkv" -> MimeTypes.VIDEO_MATROSKA
        "mp3" -> MimeTypes.AUDIO_MPEG
        "m3u8" -> MimeTypes.APPLICATION_M3U8
        "mpd" -> MimeTypes.APPLICATION_MPD
        else -> null
    }

    private fun showFatalError(message: String) {
        val text = TextView(this).apply {
            text = message
            setTextColor(android.graphics.Color.WHITE)
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(32, 32, 32, 32)
            setBackgroundColor(android.graphics.Color.BLACK)
        }
        setContentView(text)
    }

    override fun onStop() {
        if (::playerView.isInitialized) playerView.player = null
        player?.release()
        player = null
        trackSelector = null
        super.onStop()
    }

    companion object {
        private const val TAG = "VividOfflinePlayer"
        const val EXTRA_DOWNLOAD_ID = "com.vividcinema.app.download.ID"
        const val EXTRA_LOCAL_FILE = "com.vividcinema.app.download.LOCAL_FILE"
    }
}
