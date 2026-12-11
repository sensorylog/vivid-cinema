package com.vividcinema.app.ui

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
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
import androidx.media3.ui.PlayerView
import com.vividcinema.app.data.download.NativeDownloadRepository
import kotlinx.coroutines.delay

@Composable
fun NativeDownloadsScreen(
    @Suppress("UNUSED_PARAMETER") repository: NativeDownloadRepository,
    profileId: String,
    onPlay: (String, String) -> Unit
) {
    val context = LocalContext.current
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
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(Modifier.height(28.dp))
        Text("My Downloads", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(NativeDownloadRepository.DOWNLOADS_DISABLED_MESSAGE, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text("Your existing files are not deleted. You can still open a video already stored on this device.",
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        Button(onClick = { picker.launch(arrayOf("video/*")) }) { Text("Open an offline video") }
    }
}

@Composable
fun NativeOfflinePlayerScreen(uri: String, title: String, profileId: String = "default", onBack: () -> Unit) {
    val context = LocalContext.current
    val preferences = remember(profileId) { context.getSharedPreferences("vivid-offline-playback", Context.MODE_PRIVATE) }
    val key = remember(uri, profileId) { "position_" + uri.hashCode() + "_" + profileId.hashCode() }
    val player = remember(uri) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(Uri.parse(uri)))
            prepare()
            playWhenReady = true
        }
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
