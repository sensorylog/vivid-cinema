/*
 * Vivid Cinema offline player backed by the Reikai-derived Media3 cache engine.
 */
package com.vividcinema.app.download

import android.os.Bundle
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView

class VividOfflinePlayerActivity : ComponentActivity() {
    private var player: ExoPlayer? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra(EXTRA_DOWNLOAD_ID) ?: run { finish(); return }
        val request = VividDownloadStore.request(this, id) ?: run { finish(); return }
        val stored = runCatching { VividDownloadStore.manager(this).downloadIndex.getDownload(id) }.getOrNull()
        if (stored?.state != androidx.media3.exoplayer.offline.Download.STATE_COMPLETED) {
            finish()
            return
        }

        val view = PlayerView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            useController = true
        }
        setContentView(view)
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(VividDownloadStore.playbackDataSourceFactory(this, request))
            )
            .build()
            .also { exo ->
                view.player = exo
                val mediaItem = MediaItem.Builder()
                    .setUri(request.uri)
                    .setStreamKeys(request.streamKeys)
                    .build()
                exo.setMediaItem(mediaItem)
                exo.prepare()
                exo.playWhenReady = true
            }
    }

    override fun onStop() {
        player?.release()
        player = null
        super.onStop()
    }

    companion object {
        const val EXTRA_DOWNLOAD_ID = "com.vividcinema.app.download.ID"
    }
}
