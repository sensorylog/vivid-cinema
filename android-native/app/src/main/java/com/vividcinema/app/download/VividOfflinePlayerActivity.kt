/*
 * Vivid Cinema offline player.
 */
package com.vividcinema.app.download

import android.content.pm.ActivityInfo
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.DecoderManager
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.DecoderMode
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory
import java.io.File

@UnstableApi
class VividOfflinePlayerActivity : ComponentActivity() {
    private var player: ExoPlayer? = null
    private var trackSelector: DefaultTrackSelector? = null
    private var decoderManager: DecoderManager? = null
    private var ffmpegRecoveryAttempted = false
    private lateinit var playerView: PlayerView
    private lateinit var toolsBar: View
    private lateinit var errorPanel: LinearLayout
    private lateinit var errorMessage: TextView
    private var immersive = false
    private var zoomed = false
    private var resumeAfterStop = false
    private var automaticIoRetries = 0
    private var savedPositionMs = C.TIME_UNSET
    private var mediaId: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = android.graphics.Color.BLACK
        window.navigationBarColor = android.graphics.Color.BLACK
        WindowInsetsControllerCompat(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())

        mediaId = intent.getStringExtra(EXTRA_DOWNLOAD_ID).orEmpty()
        if (mediaId.isBlank()) {
            showFatalError("We couldn't open this download. Return to Downloads and try again.")
            return
        }

        val localPath = intent.getStringExtra(EXTRA_LOCAL_FILE)
        val request = if (localPath.isNullOrBlank()) VividDownloadStore.request(this, mediaId) else null
        if (localPath.isNullOrBlank() && request == null) {
            showFatalError("This download is no longer available. Remove it from Downloads and download it again.")
            return
        }
        if (request != null) {
            val stored = runCatching {
                VividDownloadStore.manager(this).downloadIndex.getDownload(mediaId)
            }.getOrNull()
            if (stored?.state != androidx.media3.exoplayer.offline.Download.STATE_COMPLETED) {
                showFatalError("This download isn't finished yet. Wait until it completes, then try again.")
                return
            }
        }

        val localFile = localPath?.let(::File)
        if (localPath != null && (localFile?.isFile != true || localFile.length() <= 0L || !localFile.canRead())) {
            showFatalError("This download is unavailable. Download it again, then try playing it.")
            return
        }

        savedPositionMs = savedInstanceState?.getLong(STATE_POSITION, C.TIME_UNSET) ?: C.TIME_UNSET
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
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
        errorPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(20), dp(18), dp(20), dp(18))
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                setColor(0xF0141720.toInt())
                setStroke(dp(1), 0x55FFFFFF)
            }
            visibility = View.GONE
        }
        errorMessage = TextView(this).apply {
            setTextColor(android.graphics.Color.WHITE)
            textSize = 14f
            gravity = Gravity.CENTER
            setLineSpacing(dp(3).toFloat(), 1f)
        }
        errorPanel.addView(errorMessage, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ))
        val actions = LinearLayout(this).apply {
            gravity = Gravity.CENTER
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(14), 0, 0)
        }
        actions.addView(actionButton("Try again") { retryPlayback() }, LinearLayout.LayoutParams(0, dp(44), 1f).apply { marginEnd = dp(8) })
        actions.addView(actionButton("Back to downloads") { finish() }, LinearLayout.LayoutParams(0, dp(44), 1f))
        errorPanel.addView(actions)
        root.addView(playerView)
        root.addView(errorPanel, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ).apply { leftMargin = dp(18); rightMargin = dp(18) })
        toolsBar = buildToolsBar()
        root.addView(toolsBar, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ).apply { leftMargin = dp(8); rightMargin = dp(8); topMargin = dp(8) })
        playerView.setControllerVisibilityListener(androidx.media3.ui.PlayerView.ControllerVisibilityListener { visibility ->
            if (!immersive && errorPanel.visibility != View.VISIBLE) toolsBar.visibility = visibility
        })
        setContentView(root)

        val selector = DefaultTrackSelector(this)
        trackSelector = selector
        val decoderManager = DecoderManager()
        this.decoderManager = decoderManager
        val renderersFactory = NextRenderersFactory(this)
        renderersFactory.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
        renderersFactory.setDecoderManager(decoderManager)
        val builder = ExoPlayer.Builder(this, renderersFactory).setTrackSelector(selector)
        if (request != null) {
            builder.setMediaSourceFactory(
                DefaultMediaSourceFactory(VividDownloadStore.playbackDataSourceFactory(this, request))
            )
        }

        player = builder.build().also { exo ->
            // Attach before preparing media so Media3 can select bundled FFmpeg decoders.
            decoderManager.attach(exo)
            exo.setSeekBackIncrementMs(10_000)
            exo.setSeekForwardIncrementMs(15_000)
            exo.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .build(),
                true
            )
            exo.setHandleAudioBecomingNoisy(true)
            playerView.player = exo
            exo.addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) {
                    val details = generateSequence<Throwable>(error) { it.cause }
                        .mapNotNull { it.message }
                        .joinToString("\n")
                        .ifBlank { error.localizedMessage.orEmpty() }
                    android.util.Log.e(TAG, "Offline playback failed for " + mediaId + " (" + error.errorCodeName + ")", error)
                    // AUTO prefers device codecs but can select FFmpeg when a format is unsupported.
                    // If a device codec fails at runtime, make one controlled software-decoder retry.
                    if (!ffmpegRecoveryAttempted &&
                        (error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED ||
                         error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ||
                         error.errorCode == PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED ||
                         error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES ||
                         error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED)
                    ) {
                        ffmpegRecoveryAttempted = true
                        errorPanel.visibility = View.GONE
                        runCatching {
                            decoderManager.selectVideoDecoder(DecoderMode.FFMPEG)
                            decoderManager.selectAudioDecoder(DecoderMode.FFMPEG)
                            exo.seekTo(exo.currentPosition.coerceAtLeast(0L))
                            exo.prepare()
                            exo.playWhenReady = true
                        }.onFailure {
                            android.util.Log.w(TAG, "FFmpeg decoder fallback could not be started", it)
                        }
                        return
                    }
                    if (error.errorCodeName.startsWith("ERROR_CODE_IO_") && automaticIoRetries < 2) {
                        automaticIoRetries += 1
                        errorPanel.visibility = View.GONE
                        android.os.Handler(mainLooper).postDelayed({
                            if (!isFinishing && player === exo) {
                                exo.seekTo(exo.currentPosition.coerceAtLeast(0L))
                                exo.prepare()
                                exo.playWhenReady = true
                            }
                        }, 450L)
                        return
                    }
                    val guidance = OfflinePlaybackErrors.message(details)
                    errorMessage.text = guidance
                    errorPanel.visibility = View.VISIBLE
                    toolsBar.visibility = View.GONE
                    playerView.hideController()
                }

                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_READY) {
                        automaticIoRetries = 0
                        errorPanel.visibility = View.GONE
                        playerView.showController()
                    }
                }

                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    if (isPlaying) errorPanel.visibility = View.GONE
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
            if (savedPositionMs > 0L && savedPositionMs != C.TIME_UNSET) exo.seekTo(savedPositionMs)
            exo.playWhenReady = true
        }
    }

    private fun buildToolsBar(): View {
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(7), dp(7), dp(7), dp(7))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(0xD9151822.toInt())
                setStroke(dp(1), 0x45FFFFFF)
            }
        }
        val firstRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val secondRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(5), 0, 0)
        }
        addTool(firstRow, "Speed · 1×") { control -> showSpeedMenu(control) }
        addTool(firstRow, "Audio") { showTrackDialog(C.TRACK_TYPE_AUDIO, "Audio tracks") }
        addTool(firstRow, "Subtitles") { showTrackDialog(C.TRACK_TYPE_TEXT, "Subtitles") }
        addTool(secondRow, "Aspect · Fit") { control ->
            zoomed = !zoomed
            playerView.resizeMode = if (zoomed) AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            else AspectRatioFrameLayout.RESIZE_MODE_FIT
            control.text = if (zoomed) "Aspect · Fill" else "Aspect · Fit"
        }
        addTool(secondRow, "Fullscreen") { control -> toggleFullscreen(control) }
        panel.addView(firstRow)
        panel.addView(secondRow)
        return panel
    }

    private fun addTool(parent: LinearLayout, label: String, action: (TextView) -> Unit) {
        val control = TextView(this).apply {
            text = label
            textSize = 11f
            letterSpacing = .01f
            gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setTextColor(android.graphics.Color.WHITE)
            setPadding(dp(7), dp(8), dp(7), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(11).toFloat()
                setColor(0xE9252935.toInt())
                setStroke(dp(1), 0x45FFFFFF)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { action(this) }
        }
        parent.addView(control, LinearLayout.LayoutParams(0, dp(42), 1f).apply { marginEnd = dp(5) })
    }

    private fun actionButton(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { action() }
    }

    private fun toggleFullscreen(control: TextView) {
        immersive = !immersive
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (immersive) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            WindowCompat.setDecorFitsSystemWindows(window, false)
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            toolsBar.visibility = View.GONE
            control.text = "Exit fullscreen"
        } else {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            WindowCompat.setDecorFitsSystemWindows(window, true)
            controller.show(WindowInsetsCompat.Type.systemBars())
            control.text = "Fullscreen"
            playerView.showController()
        }
    }

    private fun showSpeedMenu(anchor: View) {
        val speeds = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)
        PopupMenu(this, anchor).apply {
            speeds.forEachIndexed { index, speed ->
                menu.add(0, index, index, if (speed == 1f) "Normal (1×)" else speed.toString() + "×")
            }
            setOnMenuItemClickListener { item ->
                val speed = speeds.getOrNull(item.itemId) ?: 1f
                player?.setPlaybackSpeed(speed)
                (anchor as? TextView)?.text = "Speed · " + speed + "×"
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
        }.onFailure { android.util.Log.w(TAG, "Could not open " + title + " selector", it) }
    }

    private fun retryPlayback() {
        val exo = player ?: return
        errorPanel.visibility = View.GONE
        exo.seekTo(exo.currentPosition.coerceAtLeast(0L))
        exo.prepare()
        exo.playWhenReady = true
    }

    private fun mimeTypeFor(file: File): String? = when (file.extension.lowercase()) {
        "mp4", "m4v" -> MimeTypes.VIDEO_MP4
        "m4a", "m4b" -> MimeTypes.AUDIO_MP4
        "webm" -> MimeTypes.VIDEO_WEBM
        "mkv" -> MimeTypes.VIDEO_MATROSKA
        "mp3" -> MimeTypes.AUDIO_MPEG
        "m3u8" -> MimeTypes.APPLICATION_M3U8
        "mpd" -> MimeTypes.APPLICATION_MPD
        else -> null
    }

    private fun showFatalError(message: String) {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(28), dp(28), dp(28), dp(28))
            setBackgroundColor(android.graphics.Color.BLACK)
        }
        root.addView(TextView(this).apply {
            text = message
            setTextColor(android.graphics.Color.WHITE)
            textSize = 16f
            gravity = Gravity.CENTER
        })
        root.addView(actionButton("Back to downloads") { finish() })
        setContentView(root)
    }

    override fun onStart() {
        super.onStart()
        if (resumeAfterStop) {
            player?.playWhenReady = true
            resumeAfterStop = false
        }
    }

    override fun onStop() {
        player?.let { exo ->
            resumeAfterStop = exo.playWhenReady && !exo.isPlayingAd
            exo.pause()
        }
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        player?.let { outState.putLong(STATE_POSITION, it.currentPosition) }
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        if (::playerView.isInitialized) playerView.player = null
        decoderManager?.detach()
        decoderManager = null
        player?.release()
        player = null
        trackSelector = null
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "VividOfflinePlayer"
        private const val STATE_POSITION = "vivid.offline.position"
        const val EXTRA_DOWNLOAD_ID = "com.vividcinema.app.download.ID"
        const val EXTRA_LOCAL_FILE = "com.vividcinema.app.download.LOCAL_FILE"
    }
}
