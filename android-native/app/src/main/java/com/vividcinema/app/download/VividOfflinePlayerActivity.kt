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
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(40, 24, 40, 24)
            setBackgroundColor(0xE6101116.toInt())
            visibility = View.GONE
        }
        root.addView(playerView)
        root.addView(
            errorView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            ).apply { leftMargin = 24; rightMargin = 24 }
        )
        root.addView(buildToolsBar(), FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        ))
        setContentView(root)

        val selector = DefaultTrackSelector(this)
        trackSelector = selector
        val builder = ExoPlayer.Builder(this).setTrackSelector(selector)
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
                    val detail = error.cause?.message
                        ?: error.localizedMessage
                        ?: "The media format or downloaded data may be unsupported."
                    errorView.text = "Unable to play this download.\n\n$detail"
                    errorView.visibility = View.VISIBLE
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
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
            setPadding(10, 10, 10, 10)
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xE9151822.toInt(), 0xA9090B11.toInt())).apply { cornerRadius = 20f; setStroke(1, 0x35FFFFFF) }
        }
        addTool(bar, "1×  SPEED") { showSpeedMenu(it) }
        addTool(bar, "♫  AUDIO") { showTrackDialog(C.TRACK_TYPE_AUDIO, "Audio tracks") }
        addTool(bar, "CC  SUBTITLES") { showTrackDialog(C.TRACK_TYPE_TEXT, "Subtitles") }
        addTool(bar, "FIT  ASPECT") {
            zoomed = !zoomed
            playerView.resizeMode = if (zoomed) {
                AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            } else {
                AspectRatioFrameLayout.RESIZE_MODE_FIT
            }
            it.text = if (zoomed) "FIT  ASPECT" else "ZOOM  ASPECT"
        }
        addTool(bar, "⛶  FULLSCREEN") {
            immersive = !immersive
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            if (immersive) {
                WindowCompat.setDecorFitsSystemWindows(window, false)
                controller.hide(WindowInsetsCompat.Type.systemBars())
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                it.text = "×  EXIT FULLSCREEN"
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
                WindowCompat.setDecorFitsSystemWindows(window, true)
                it.text = "⛶  FULLSCREEN"
            }
        }
        return bar
    }

    private fun addTool(parent: LinearLayout, label: String, action: (TextView) -> Unit) {
        val control = TextView(this).apply {
            text = label
            textSize = 10f
            letterSpacing = .04f
            gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setTextColor(android.graphics.Color.WHITE)
            setPadding(13, 12, 13, 12)
            background = GradientDrawable().apply { cornerRadius = 13f; setColor(0xD9252935.toInt()); setStroke(1, 0x45FFFFFF) }
            isClickable = true
            isFocusable = true
            setOnClickListener { action(this) }
        }
        parent.addView(control, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ))
    }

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
