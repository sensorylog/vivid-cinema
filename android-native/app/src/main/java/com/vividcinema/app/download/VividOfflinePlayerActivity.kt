/*
 * Vivid Cinema offline player.
 */
package com.vividcinema.app.download

import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Typeface
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.SeekBar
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
import java.util.Locale
import kotlinx.coroutines.runBlocking

@UnstableApi
class VividOfflinePlayerActivity : ComponentActivity() {
    private var player: ExoPlayer? = null
    private var trackSelector: DefaultTrackSelector? = null
    private var decoderManager: DecoderManager? = null
    private var ffmpegRecoveryAttempted = false
    private lateinit var playerView: PlayerView
    private lateinit var toolsBar: FrameLayout
    private lateinit var seekBar: SeekBar
    private lateinit var positionLabel: TextView
    private lateinit var durationLabel: TextView
    private lateinit var playButton: TextView
    private lateinit var lockButton: TextView
    private lateinit var titleLabel: TextView
    private lateinit var nextEpisodeButton: TextView
    private var nextEpisode: NextEpisode? = null
    private data class NextEpisode(val id: String, val label: String, val localFile: String?)
    private data class CurrentEpisode(val titleId: Int, val mediaType: String, val episodeLabel: String)
    private var isSeeking = false
    private var locked = false
    private var lastPersistedPositionMs = 0L
    private val resumePreferences by lazy { getSharedPreferences("vivid_offline_playback", MODE_PRIVATE) }
    private val uiHandler = Handler(Looper.getMainLooper())
    private val hideControlsRunnable = Runnable {
        if (player?.isPlaying == true && !locked && errorPanel.visibility != View.VISIBLE) toolsBar.visibility = View.GONE
    }
    private val progressUpdater = object : Runnable {
        override fun run() { updateProgress(); uiHandler.postDelayed(this, 500L) }
    }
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
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        immersive = true
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = android.graphics.Color.BLACK
        window.navigationBarColor = android.graphics.Color.BLACK
        WindowInsetsControllerCompat(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }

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

        savedPositionMs = savedInstanceState?.getLong(STATE_POSITION, C.TIME_UNSET)
            ?.takeIf { it != C.TIME_UNSET }
            ?: resumePreferences.getLong(resumeKey(), 0L)
        val root = FrameLayout(this).apply {
            setBackgroundColor(android.graphics.Color.BLACK)
            keepScreenOn = true
        }
        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            useController = false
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
        toolsBar = buildToolsBar()
        root.addView(toolsBar, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ))
        root.addView(errorPanel, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ).apply { leftMargin = dp(18); rightMargin = dp(18) })
        playerView.isClickable = true
        playerView.setOnClickListener {
            if (locked) {
                locked = false
                lockButton.text = "Lock"
                showControls()
            } else toggleControls()
        }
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
                        updatePlayButton()
                        updateProgress()
                        showControls()
                        scheduleHideControls()
                    } else if (playbackState == Player.STATE_ENDED) {
                        resumePreferences.edit().remove(resumeKey()).apply()
                        if (nextEpisode != null && ::nextEpisodeButton.isInitialized) {
                            nextEpisodeButton.visibility = View.VISIBLE
                            showControls()
                        }
                    }
                }

                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    if (isPlaying) errorPanel.visibility = View.GONE
                    updatePlayButton()
                    if (isPlaying) scheduleHideControls() else showControls()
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
        uiHandler.post(progressUpdater)
        updatePlayButton()
        updateProgress()
        scheduleHideControls()
        resolveNextEpisode()
    }

    private fun buildToolsBar(): FrameLayout {
        val overlay = FrameLayout(this)
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(7), dp(12), dp(7))
            background = controllerPanel()
        }
        val back = controlButton("‹", 30f) { finish() }
        titleLabel = TextView(this).apply {
            text = displayTitle()
            setTextColor(android.graphics.Color.WHITE)
            textSize = 15f
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        val settings = controlButton("⋯", 25f) { showPlayerMenu(it) }
        top.addView(back, LinearLayout.LayoutParams(dp(42), dp(42)))
        top.addView(titleLabel, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(10); marginEnd = dp(8) })
        top.addView(settings, LinearLayout.LayoutParams(dp(44), dp(42)))
        overlay.addView(top, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP).apply {
            leftMargin = dp(14); rightMargin = dp(14); topMargin = dp(14)
        })

        val center = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = controllerPanel()
        }
        val rewind = controlButton("↶ 10", 16f) {
            player?.let { it.seekTo((it.currentPosition - 10_000L).coerceAtLeast(0L)); showControls() }
        }
        playButton = controlButton("▶", 25f) {
            player?.let { if (it.isPlaying) it.pause() else it.play() }
            updatePlayButton()
            scheduleHideControls()
        }
        val forward = controlButton("10 ↷", 16f) {
            player?.let { exo ->
                val end = exo.duration.takeIf { it > 0L } ?: Long.MAX_VALUE
                exo.seekTo((exo.currentPosition + 10_000L).coerceAtMost(end))
                showControls()
            }
        }
        center.addView(rewind, LinearLayout.LayoutParams(dp(74), dp(54)).apply { marginEnd = dp(8) })
        center.addView(playButton, LinearLayout.LayoutParams(dp(66), dp(60)).apply { marginEnd = dp(8) })
        center.addView(forward, LinearLayout.LayoutParams(dp(74), dp(54)))
        overlay.addView(center, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(10), dp(14), dp(9))
            background = controllerPanel()
        }
        val timeline = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        positionLabel = TextView(this).apply {
            text = "0:00"; setTextColor(android.graphics.Color.WHITE); textSize = 11f; typeface = Typeface.MONOSPACE
        }
        durationLabel = TextView(this).apply {
            text = "0:00"; setTextColor(0xFFB5BDCC.toInt()); textSize = 11f; typeface = Typeface.MONOSPACE
        }
        seekBar = SeekBar(this).apply {
            max = 1000
            progressTintList = ColorStateList.valueOf(0xFFB59AFF.toInt())
            thumbTintList = ColorStateList.valueOf(android.graphics.Color.WHITE)
            progressBackgroundTintList = ColorStateList.valueOf(0x66FFFFFF)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar, progress: Int, fromUser: Boolean) {
                    if (fromUser) {
                        val duration = player?.duration?.takeIf { it > 0L } ?: return
                        positionLabel.text = formatTime(duration * progress / bar.max)
                    }
                }
                override fun onStartTrackingTouch(bar: SeekBar) {
                    isSeeking = true
                    uiHandler.removeCallbacks(hideControlsRunnable)
                }
                override fun onStopTrackingTouch(bar: SeekBar) {
                    val duration = player?.duration?.takeIf { it > 0L } ?: 0L
                    if (duration > 0L) player?.seekTo(duration * bar.progress / bar.max)
                    isSeeking = false
                    persistPosition(true)
                    scheduleHideControls()
                }
            })
        }
        timeline.addView(positionLabel, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))
        timeline.addView(seekBar, LinearLayout.LayoutParams(0, dp(36), 1f).apply { marginStart = dp(5); marginEnd = dp(5) })
        timeline.addView(durationLabel, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))
        bottom.addView(timeline)

        val actionScroll = android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; clipToPadding = false }
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        addPlayerAction(actions, "Audio") { showTrackDialog(C.TRACK_TYPE_AUDIO, "Audio tracks") }
        addPlayerAction(actions, "Subtitles") { showTrackDialog(C.TRACK_TYPE_TEXT, "Subtitles") }
        addPlayerAction(actions, "Speed · 1×") { showSpeedMenu(it) }
        addPlayerAction(actions, "Fit") {
            zoomed = !zoomed
            playerView.resizeMode = if (zoomed) AspectRatioFrameLayout.RESIZE_MODE_ZOOM else AspectRatioFrameLayout.RESIZE_MODE_FIT
            it.text = if (zoomed) "Fill" else "Fit"
        }
        addPlayerAction(actions, "Rotate") { toggleFullscreen() }
        nextEpisodeButton = controlButton("Next episode", 11f) { playNextEpisode() }.apply { visibility = View.GONE }
        actions.addView(nextEpisodeButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { marginEnd = dp(7) })
        lockButton = controlButton("Lock", 11f) {
            locked = !locked
            lockButton.text = if (locked) "Unlock" else "Lock"
            if (locked) hideControls() else showControls()
        }
        actions.addView(lockButton, LinearLayout.LayoutParams(dp(66), dp(36)).apply { marginEnd = dp(7) })
        actionScroll.addView(actions)
        bottom.addView(actionScroll)
        overlay.addView(bottom, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
            leftMargin = dp(14); rightMargin = dp(14); bottomMargin = dp(14)
        })
        return overlay
    }

    private fun controllerPanel() = GradientDrawable().apply {
        cornerRadius = dp(17).toFloat()
        setColor(0xD90A0D14.toInt())
        setStroke(dp(1), 0x35FFFFFF)
    }

    private fun controlButton(label: String, size: Float = 13f, action: (TextView) -> Unit): TextView =
        TextView(this).apply {
            text = label; textSize = size; gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            setTextColor(android.graphics.Color.WHITE)
            setPadding(dp(5), dp(4), dp(5), dp(4))
            background = GradientDrawable().apply {
                cornerRadius = dp(13).toFloat()
                setColor(0xB9232935.toInt())
                setStroke(dp(1), 0x35FFFFFF)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { action(this) }
        }

    private fun addPlayerAction(parent: LinearLayout, label: String, action: (TextView) -> Unit) {
        val control = controlButton(label, 11f, action)
        parent.addView(control, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { marginEnd = dp(7) })
    }

    private fun displayTitle(): String {
        val request = VividDownloadStore.request(this, mediaId)
        val metadata = request?.let { VividDownloadStore.decode(it.data) }
        if (metadata != null) return if (metadata.episodeLabel.isBlank()) metadata.title else metadata.title + " · " + metadata.episodeLabel
        val torrent = VividTorrentDownloadEngine.list(this).firstOrNull { it.id == mediaId } ?: return "Now Playing"
        return if (torrent.episodeLabel.isBlank()) torrent.title else torrent.title + " · " + torrent.episodeLabel
    }

    private fun currentEpisode(): CurrentEpisode? {
        val request = VividDownloadStore.request(this, mediaId)
        val metadata = request?.let { VividDownloadStore.decode(it.data) }
        if (metadata != null) return CurrentEpisode(metadata.titleId, metadata.mediaType, metadata.episodeLabel)
        val torrent = VividTorrentDownloadEngine.list(this).firstOrNull { it.id == mediaId } ?: return null
        return CurrentEpisode(torrent.titleId, torrent.mediaType, torrent.episodeLabel)
    }

    private fun resolveNextEpisode() {
        val current = currentEpisode()
        val currentOrder = current?.takeIf { it.mediaType == "tv" }?.let { OfflineEpisodeOrder.parse(it.episodeLabel) }
        if (current == null || current.titleId <= 0 || currentOrder == null) return
        Thread {
            val direct = runCatching {
                runBlocking { VividDownloadStore.list(this@VividOfflinePlayerActivity) }
            }.getOrDefault(emptyList()).mapNotNull { item ->
                if (item.metadata.titleId != current.titleId || item.metadata.mediaType != "tv" ||
                    item.download.state != androidx.media3.exoplayer.offline.Download.STATE_COMPLETED
                ) return@mapNotNull null
                val order = OfflineEpisodeOrder.parse(item.metadata.episodeLabel) ?: return@mapNotNull null
                if (order <= currentOrder) return@mapNotNull null
                order to NextEpisode(item.id, item.metadata.episodeLabel, null)
            }

            val torrents = VividTorrentDownloadEngine.list(this@VividOfflinePlayerActivity).mapNotNull { job ->
                if (job.titleId != current.titleId || job.mediaType != "tv" || job.status != "completed") return@mapNotNull null
                val file = job.filePath?.let(::File)?.takeIf { it.isFile && it.canRead() } ?: return@mapNotNull null
                val order = OfflineEpisodeOrder.parse(job.episodeLabel) ?: return@mapNotNull null
                if (order <= currentOrder) return@mapNotNull null
                order to NextEpisode(job.id, job.episodeLabel, file.absolutePath)
            }

            val candidate = (direct + torrents).distinctBy { it.second.id }.minByOrNull { it.first }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                nextEpisode = candidate?.second
                if (::nextEpisodeButton.isInitialized && nextEpisode != null) {
                    val order = OfflineEpisodeOrder.parse(nextEpisode!!.label)
                    nextEpisodeButton.text = if (order != null) {
                        "Next · S" + order.season.toString().padStart(2, '0') + " E" + order.episode.toString().padStart(2, '0')
                    } else "Next episode"
                    updateProgress()
                }
            }
        }.start()
    }

    private fun playNextEpisode() {
        val next = nextEpisode ?: return
        persistPosition(true)
        val intent = Intent(this, VividOfflinePlayerActivity::class.java)
            .putExtra(EXTRA_DOWNLOAD_ID, next.id)
        next.localFile?.let { intent.putExtra(EXTRA_LOCAL_FILE, it) }
        startActivity(intent)
        finish()
    }

    private fun showControls() {
        if (!::toolsBar.isInitialized || errorPanel.visibility == View.VISIBLE) return
        toolsBar.visibility = View.VISIBLE
        scheduleHideControls()
    }

    private fun hideControls() {
        if (::toolsBar.isInitialized) toolsBar.visibility = View.GONE
        uiHandler.removeCallbacks(hideControlsRunnable)
    }

    private fun toggleControls() {
        if (locked) return
        if (toolsBar.visibility == View.VISIBLE) hideControls() else showControls()
    }

    private fun scheduleHideControls() {
        uiHandler.removeCallbacks(hideControlsRunnable)
        if (player?.isPlaying == true && !locked) uiHandler.postDelayed(hideControlsRunnable, 4_000L)
    }

    private fun updatePlayButton() {
        if (::playButton.isInitialized) playButton.text = if (player?.isPlaying == true) "Ⅱ" else "▶"
    }

    private fun updateProgress() {
        val exo = player ?: return
        if (!::seekBar.isInitialized || !::positionLabel.isInitialized || !::durationLabel.isInitialized) return
        val duration = exo.duration.takeIf { it > 0L } ?: 0L
        val position = exo.currentPosition.coerceAtLeast(0L)
        if (!isSeeking) {
            seekBar.progress = if (duration > 0L) ((position.toDouble() / duration) * seekBar.max).toInt().coerceIn(0, seekBar.max) else 0
            positionLabel.text = formatTime(position)
        }
        durationLabel.text = formatTime(duration)
        persistPosition(false)
        if (::nextEpisodeButton.isInitialized && nextEpisode != null) {
            val remaining = duration - position
            val shouldOfferNext = exo.playbackState == Player.STATE_ENDED || (duration > 0L && remaining in 0L..30_000L)
            nextEpisodeButton.visibility = if (shouldOfferNext) View.VISIBLE else View.GONE
            if (shouldOfferNext && toolsBar.visibility != View.VISIBLE) showControls()
        }
    }

    private fun formatTime(valueMs: Long): String {
        val seconds = valueMs.coerceAtLeast(0L) / 1000L
        val hours = seconds / 3600L
        val minutes = (seconds % 3600L) / 60L
        val remainder = seconds % 60L
        return if (hours > 0L) String.format(Locale.US, "%d:%02d:%02d", hours, minutes, remainder)
        else String.format(Locale.US, "%d:%02d", minutes, remainder)
    }

    private fun resumeKey() = "position:" + mediaId

    private fun persistPosition(force: Boolean) {
        val exo = player ?: return
        val position = exo.currentPosition.coerceAtLeast(0L)
        val duration = exo.duration
        if (exo.playbackState == Player.STATE_ENDED || (duration > 0L && position >= duration - 15_000L)) {
            resumePreferences.edit().remove(resumeKey()).apply()
            lastPersistedPositionMs = 0L
            return
        }
        if (position <= 0L) return
        if (force || kotlin.math.abs(position - lastPersistedPositionMs) >= 5_000L) {
            resumePreferences.edit().putLong(resumeKey(), position).apply()
            lastPersistedPositionMs = position
        }
    }

    private fun actionButton(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { action() }
    }

    private fun toggleFullscreen() {
        immersive = !immersive
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (immersive) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            WindowCompat.setDecorFitsSystemWindows(window, false)
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            WindowCompat.setDecorFitsSystemWindows(window, true)
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
        showControls()
    }

    private fun showPlayerMenu(anchor: View) {
        PopupMenu(this, anchor).apply {
            menu.add(0, 1, 1, "Audio tracks")
            menu.add(0, 2, 2, "Subtitles")
            menu.add(0, 3, 3, "Playback speed")
            menu.add(0, 4, 4, if (zoomed) "Fit screen" else "Fill screen")
            menu.add(0, 5, 5, if (immersive) "Exit landscape" else "Enter landscape")
            setOnMenuItemClickListener { item ->
                when (item.itemId) {
                    1 -> showTrackDialog(C.TRACK_TYPE_AUDIO, "Audio tracks")
                    2 -> showTrackDialog(C.TRACK_TYPE_TEXT, "Subtitles")
                    3 -> showSpeedMenu(anchor)
                    4 -> {
                        zoomed = !zoomed
                        playerView.resizeMode = if (zoomed) AspectRatioFrameLayout.RESIZE_MODE_ZOOM else AspectRatioFrameLayout.RESIZE_MODE_FIT
                    }
                    5 -> toggleFullscreen()
                }
                showControls()
                true
            }
            show()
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
                showControls()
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
        showControls()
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
            scheduleHideControls()
        }
    }

    override fun onStop() {
        persistPosition(true)
        player?.let { exo ->
            resumeAfterStop = exo.playWhenReady && !exo.isPlayingAd
            exo.pause()
        }
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        player?.let { outState.putLong(STATE_POSITION, it.currentPosition) }
        persistPosition(true)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        uiHandler.removeCallbacks(progressUpdater)
        uiHandler.removeCallbacks(hideControlsRunnable)
        persistPosition(true)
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
