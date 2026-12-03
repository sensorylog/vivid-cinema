package com.vividcinema.app.ui

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.unit.dp
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.vividcinema.app.data.catalog.CinemaTitle
import com.vividcinema.app.data.playback.NativePlaybackRepository
import com.vividcinema.app.data.playback.PlaybackServer
import kotlinx.coroutines.launch

@Composable
fun NativePlayerScreen(title: CinemaTitle, repository: NativePlaybackRepository, onBack: () -> Unit) {
    var server by remember { mutableStateOf(PlaybackServer.PRIMARY) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var subtitlesEnabled by remember { mutableStateOf(true) }
    var speed by remember { mutableFloatStateOf(1f) }
    var seasonText by remember { mutableStateOf("1") }
    var episodeText by remember { mutableStateOf("1") }
    var duration by remember { mutableStateOf(0L) }
    var position by remember { mutableStateOf(0L) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val exoPlayer = remember { ExoPlayer.Builder(context).build() }

    fun start(selectedServer: PlaybackServer) {
        server = selectedServer
        loading = true
        error = null
        exoPlayer.stop()
        scope.launch {
            try {
                val season = seasonText.toIntOrNull()
                val episode = episodeText.toIntOrNull()
                val resolved = repository.resolve(title.id, title.mediaType, title.title, selectedServer,
                    if (title.mediaType == "tv") season else null,
                    if (title.mediaType == "tv") episode else null)
                val item = MediaItem.Builder().setUri(resolved.url)
                    .apply { resolved.mimeType?.let { setMimeType(it) } }
                    .setMediaMetadata(androidx.media3.common.MediaMetadata.Builder().setTitle(title.title).build())
                    .apply {
                        if (resolved.subtitles.isNotEmpty()) {
                            setSubtitleConfigurations(resolved.subtitles.map { subtitle ->
                                MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(subtitle.url))
                                    .setMimeType(subtitle.mimeType).setLanguage(subtitle.language)
                                    .setLabel(subtitle.label).setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()
                            })
                        }
                    }.build()
                val httpFactory = DefaultHttpDataSource.Factory().setConnectTimeoutMs(12_000)
                    .setReadTimeoutMs(20_000).setAllowCrossProtocolRedirects(false)
                    .setDefaultRequestProperties(resolved.headers)
                val baseFactory = DefaultDataSource.Factory(context, httpFactory)
                val guardedFactory = ResolvingDataSource.Factory(baseFactory, object : ResolvingDataSource.Resolver {
                    override fun resolveDataSpec(dataSpec: DataSpec): DataSpec {
                        require(repository.isAllowedMediaUrl(dataSpec.uri.toString())) {
                            "A media segment or subtitle URL was outside Vivid's approved HTTPS hosts."
                        }
                        return dataSpec
                    }
                })
                exoPlayer.setMediaSource(DefaultMediaSourceFactory(guardedFactory).createMediaSource(item))
                exoPlayer.prepare()
                exoPlayer.playWhenReady = true
                exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters.buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled).build()
            } catch (e: Exception) {
                error = e.message ?: "Vivid could not start this stream."
            } finally { loading = false }
        }
    }

    LaunchedEffect(Unit) { start(PlaybackServer.PRIMARY) }
    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                duration = exoPlayer.duration.coerceAtLeast(0L)
                position = exoPlayer.currentPosition.coerceAtLeast(0L)
            }
            override fun onPlayerError(playbackException: PlaybackException) {
                error = when (playbackException.errorCode) {
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
                    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ->
                        "Connection lost. Check your network or try the other Vivid server."
                    PlaybackException.ERROR_CODE_DECODING_FAILED,
                    PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED ->
                        "This stream format or encoding is not supported on this device."
                    else -> "Playback stopped unexpectedly. Try the other Vivid server."
                }
            }
        }
        exoPlayer.addListener(listener)
        onDispose { exoPlayer.removeListener(listener); exoPlayer.release() }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = onBack) { Text("Back") }
            Text(title.title, modifier = Modifier.weight(1f).padding(start = 12.dp),
                maxLines = 1, style = MaterialTheme.typography.titleMedium)
        }
        Box(Modifier.fillMaxWidth().height(240.dp).background(androidx.compose.ui.graphics.Color.Black),
            contentAlignment = Alignment.Center) {
            AndroidView(factory = { viewContext ->
                PlayerView(viewContext).apply {
                    player = exoPlayer
                    useController = true
                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                }
            }, update = { it.player = exoPlayer }, modifier = Modifier.fillMaxSize())
            if (loading) CircularProgressIndicator()
        }
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Streaming with " + server.label, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (title.mediaType == "tv") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(seasonText, { seasonText = it.filter(Char::isDigit).take(3) },
                        modifier = Modifier.weight(1f), label = { Text("Season") }, singleLine = true)
                    OutlinedTextField(episodeText, { episodeText = it.filter(Char::isDigit).take(3) },
                        modifier = Modifier.weight(1f), label = { Text("Episode") }, singleLine = true)
                }
                Button(onClick = { start(server) }, enabled = !loading && (seasonText.toIntOrNull() ?: 0) > 0 && (episodeText.toIntOrNull() ?: 0) > 0) {
                    Text("Play episode")
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PlaybackServer.entries.forEach { candidate ->
                    if (candidate == server) Button(onClick = { if (!loading) start(candidate) }) { Text(candidate.label) }
                    else OutlinedButton(onClick = { if (!loading) start(candidate) }) { Text(candidate.label) }
                }
            }
            if (error != null) {
                Text(error!!, color = MaterialTheme.colorScheme.error)
                Button(onClick = { start(server) }, enabled = !loading) { Text("Retry server") }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Subtitles", modifier = Modifier.weight(1f))
                OutlinedButton(onClick = {
                    subtitlesEnabled = !subtitlesEnabled
                    exoPlayer.trackSelectionParameters = exoPlayer.trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled).build()
                }) { Text(if (subtitlesEnabled) "On" else "Off") }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Speed")
                listOf(0.75f, 1f, 1.25f, 1.5f, 2f).forEach { rate ->
                    if (speed == rate) Button(onClick = { speed = rate; exoPlayer.setPlaybackSpeed(rate) }) { Text(rate.toString() + "×") }
                    else OutlinedButton(onClick = { speed = rate; exoPlayer.setPlaybackSpeed(rate) }) { Text(rate.toString() + "×") }
                }
            }
            if (duration > 0) Text("Playback position: " + position / 1000 + "s / " + duration / 1000 + "s",
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("Switch to Server 2 if Server 1 cannot play this title. Vivid only plays secure, approved media URLs.",
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
    }
}
