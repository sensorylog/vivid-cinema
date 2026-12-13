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
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import java.io.File

@UnstableApi
class VividOfflinePlayerActivity : ComponentActivity() {
    private var player: ExoPlayer? = null
    private lateinit var errorView: TextView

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
        val view = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            useController = true
            controllerAutoShow = true
            controllerHideOnTouch = true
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
        root.addView(view)
        root.addView(
            errorView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            ).apply { leftMargin = 24; rightMargin = 24 }
        )
        setContentView(root)

        val builder = ExoPlayer.Builder(this)
        if (request != null) {
            builder.setMediaSourceFactory(
                DefaultMediaSourceFactory(
                    VividDownloadStore.playbackDataSourceFactory(this, request)
                )
            )
        }

        player = builder.build().also { exo ->
            view.player = exo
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
                    // DownloadRequest retains the inspected manifest type. Pass it
                    // through explicitly; extensionless signed URLs otherwise get
                    // misclassified as progressive files by the media source factory.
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
        player?.release()
        player = null
        super.onStop()
    }

    companion object {
        private const val TAG = "VividOfflinePlayer"
        const val EXTRA_DOWNLOAD_ID = "com.vividcinema.app.download.ID"
        const val EXTRA_LOCAL_FILE = "com.vividcinema.app.download.LOCAL_FILE"
    }
}
