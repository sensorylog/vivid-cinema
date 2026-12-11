package com.vividcinema.app.ui

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.offline.Download
import androidx.media3.ui.PlayerView
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.download.VividDownloadStore
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun NativeDownloadsScreen(
    repository: NativeDownloadRepository,
    profileId: String,
    onPlay: (String, String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var items by remember(profileId) { mutableStateOf(emptyList<VividDownloadStore.Item>()) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(repository, profileId) {
        while (true) {
            runCatching { repository.list(profileId) }
                .onSuccess { items = it; error = null }
                .onFailure { error = it.message ?: "Couldn't load downloads." }
            delay(900)
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(
                    uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            }
            val title = runCatching {
                context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0).orEmpty() else ""
                }
            }.getOrNull().orEmpty().ifBlank { "Offline video" }
            onPlay(uri.toString(), title)
        }
    }

    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 16.dp),
        contentPadding = PaddingValues(top = 18.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("My Downloads", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text("Downloads are saved on this device and tied to the active Vivid profile.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        }
        if (items.isEmpty()) {
            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.fillMaxWidth().padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("No downloads yet", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        Text("Choose a movie or episode, select an approved quality, and it will appear here.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
        items(items, key = { it.id }) { item ->
            val download = item.download
            val percent = download.percentDownloaded.coerceIn(0f, 100f)
            val downloaded = formatDownloadBytes(download.bytesDownloaded)
            val total = if (download.contentLength > 0) " / " + formatDownloadBytes(download.contentLength) else ""
            val status = when (download.state) {
                Download.STATE_COMPLETED -> "Ready offline · $downloaded"
                Download.STATE_FAILED -> "Failed · retry available"
                Download.STATE_STOPPED -> "Paused · $downloaded"
                Download.STATE_QUEUED -> "Queued · $downloaded"
                Download.STATE_REMOVING -> "Removing…"
                Download.STATE_DOWNLOADING -> "${percent.toInt()}% · $downloaded$total"
                else -> "Preparing · $downloaded"
            }
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(item.meta.displayTitle, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    Text(
                        listOf(item.meta.grant.quality, item.meta.grant.sourceType.uppercase(), status)
                            .filter { it.isNotBlank() }.joinToString(" · "),
                        color = if (download.state == Download.STATE_FAILED) MaterialTheme.colorScheme.error
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodySmall
                    )
                    if (download.state != Download.STATE_COMPLETED && download.state != Download.STATE_FAILED &&
                        download.state != Download.STATE_STOPPED && download.state != Download.STATE_REMOVING) {
                        LinearProgressIndicator(progress = { percent / 100f }, modifier = Modifier.fillMaxWidth())
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (download.state == Download.STATE_COMPLETED) {
                            Button(onClick = { onPlay(item.url, item.meta.displayTitle) }) { Text("Play") }
                        } else if (download.state == Download.STATE_STOPPED || download.state == Download.STATE_FAILED) {
                            Button(onClick = {
                                scope.launch {
                                    runCatching { repository.resume(item.id, profileId) }
                                        .onFailure { error = it.message ?: "Couldn't resume this download." }
                                }
                            }) { Text(if (download.state == Download.STATE_FAILED) "Retry" else "Resume") }
                        } else if (download.state == Download.STATE_DOWNLOADING || download.state == Download.STATE_QUEUED) {
                            OutlinedButton(onClick = { repository.pause(item.id) }) { Text("Pause") }
                        }
                        OutlinedButton(onClick = {
                            scope.launch {
                                runCatching { repository.remove(item.id, profileId) }
                                    .onFailure { error = it.message ?: "Couldn't remove this download." }
                            }
                        }) { Text("Delete") }
                    }
                }
            }
        }
        item {
            OutlinedButton(onClick = { picker.launch(arrayOf("video/*")) }, modifier = Modifier.fillMaxWidth()) {
                Text("Open another video stored on this device")
            }
        }
    }
}

private fun formatDownloadBytes(bytes: Long): String = when {
    bytes >= 1_073_741_824L -> String.format(Locale.US, "%.1f GB", bytes / 1_073_741_824.0)
    bytes >= 1_048_576L -> String.format(Locale.US, "%.1f MB", bytes / 1_048_576.0)
    bytes >= 1_024L -> String.format(Locale.US, "%.0f KB", bytes / 1_024.0)
    else -> "$bytes B"
}

@Composable
fun NativeOfflinePlayerScreen(uri: String, title: String, profileId: String = "default", onBack: () -> Unit) {
    val context = LocalContext.current
    val preferences = remember(profileId) { context.getSharedPreferences("vivid-offline-playback", Context.MODE_PRIVATE) }
    val key = remember(uri, profileId) { "position_" + uri.hashCode() + "_" + profileId.hashCode() }
    val request = remember(uri) { VividDownloadStore.requestFor(context, uri, profileId) }
    val player = remember(uri) {
        val builder = ExoPlayer.Builder(context)
        val instance = if (request != null) {
            builder.setMediaSourceFactory(VividDownloadStore.offlineMediaSourceFactory(context, profileId)).build()
        } else builder.build()
        val mediaItem = MediaItem.Builder().setUri(Uri.parse(uri)).apply {
            request?.mimeType?.takeIf { it.isNotBlank() }?.let { setMimeType(it) }
        }.build()
        instance.setMediaItem(mediaItem)
        instance.prepare()
        instance.playWhenReady = true
        instance
    }
    var playing by remember(uri) { mutableStateOf(true) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying }
        }
        player.addListener(listener)
        onDispose {
            preferences.edit().putLong(key, player.currentPosition.coerceAtLeast(0L)).apply()
            player.removeListener(listener)
            player.release()
        }
    }
    LaunchedEffect(player, key) {
        val saved = preferences.getLong(key, 0L)
        if (saved > 5_000L) player.seekTo(saved)
        while (true) {
            preferences.edit().putLong(key, player.currentPosition.coerceAtLeast(0L)).apply()
            delay(1000)
        }
    }
    Column(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.Black)) {
        TextButton(onClick = onBack) { Text("Done") }
        Text(title, color = androidx.compose.ui.graphics.Color.White, style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        AndroidView(factory = { PlayerView(it).apply { this.player = player; useController = true } },
            update = { it.player = player }, modifier = Modifier.fillMaxWidth().weight(1f))
        TextButton(onClick = { if (player.isPlaying) player.pause() else player.play() }) {
            Text(if (playing) "Pause" else "Play")
        }
    }
}
