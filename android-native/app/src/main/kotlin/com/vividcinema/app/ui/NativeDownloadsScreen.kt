package com.vividcinema.app.ui

import android.net.Uri
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.vividcinema.app.data.download.NativeDownloadJob
import com.vividcinema.app.data.download.NativeDownloadRepository
import kotlinx.coroutines.delay

@Composable
fun NativeDownloadsScreen(repository: NativeDownloadRepository, onPlay: (String, String) -> Unit) {
    var refresh by remember { mutableIntStateOf(0) }
    val jobs = remember(refresh) { repository.jobs() }
    val folderPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            runCatching { repository.setDestination(uri) }
            refresh++
        }
    }
    LaunchedEffect(Unit) {
        while (true) { delay(1500); refresh++ }
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp, vertical = 18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("My Downloads", style = MaterialTheme.typography.headlineSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { folderPicker.launch(repository.destination()) }) { Text("Choose folder") }
            OutlinedButton(onClick = { repository.usePrivateStorage(); refresh++ }) { Text("Use device storage") }
        }
        Text("Saved to " + (repository.destination()?.lastPathSegment ?: "Vivid device storage"),
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        if (jobs.isEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 18.dp)) {
                Text("Your downloads will appear here", style = MaterialTheme.typography.titleMedium)
                Text("Download a movie or episode when offline viewing is available for that title.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                items(jobs, key = { it.id }) { job ->
                    DownloadJobRow(job,
                        onPause = { repository.pause(job.id); refresh++ },
                        onResume = { repository.resume(job.id); refresh++ },
                        onDelete = { repository.delete(job.id); refresh++ },
                        onPlay = { job.localUri?.let { onPlay(it, job.title) } })
                }
            }
        }
    }
}

@Composable
private fun DownloadJobRow(job: NativeDownloadJob, onPause: () -> Unit, onResume: () -> Unit,
    onDelete: () -> Unit, onPlay: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(job.title, style = MaterialTheme.typography.titleMedium)
        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
            Text(downloadStatusLabel(job.status), style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (job.status in setOf("downloading", "completed")) Text("${job.progress}%", style = MaterialTheme.typography.bodySmall)
        }
        LinearProgressIndicator(progress = { job.progress / 100f }, modifier = Modifier.fillMaxWidth())
        if (job.totalBytes > 0L) Text(formatBytes(job.downloadedBytes) + " of " + formatBytes(job.totalBytes),
            style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        job.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            when (job.status) {
                "completed" -> Button(onClick = onPlay) { Text("Play") }
                "downloading", "queued" -> OutlinedButton(onClick = onPause) { Text("Pause") }
                "paused", "failed" -> Button(onClick = onResume) { Text(if (job.status == "failed") "Retry" else "Resume") }
            }
            OutlinedButton(onClick = onDelete) { Text("Remove") }
        }
    }
}

private fun downloadStatusLabel(status: String): String = when (status) {
    "queued" -> "Waiting to download"
    "downloading" -> "Downloading"
    "paused" -> "Paused"
    "completed" -> "Downloaded"
    "failed" -> "Couldn't download"
    "cancelled" -> "Cancelled"
    else -> "Preparing download"
}

private fun formatBytes(bytes: Long): String {
    if (bytes < 1024L) return "$bytes B"
    val units = listOf("KB", "MB", "GB", "TB")
    var value = bytes.toDouble()
    var unit = -1
    while (value >= 1024.0 && unit < units.lastIndex) { value /= 1024.0; unit++ }
    return String.format(java.util.Locale.US, "%.1f %s", value, units[unit])
}

@Composable
fun NativeOfflinePlayerScreen(uri: String, title: String, onBack: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val player = remember(uri) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(Uri.parse(uri)))
            prepare()
            playWhenReady = true
        }
    }
    BackHandler { onBack() }
    DisposableEffect(player) { onDispose { player.release() } }
    Column(Modifier.fillMaxSize()) {
        Button(onClick = onBack, modifier = Modifier.padding(12.dp)) { Text("Back to downloads") }
        Text(title, modifier = Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.titleMedium)
        AndroidView(factory = { ctx ->
            PlayerView(ctx).apply {
                this.player = player
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            }
        }, modifier = Modifier.fillMaxWidth().weight(1f))
    }
}
