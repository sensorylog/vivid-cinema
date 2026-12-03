package com.vividcinema.app.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import android.net.Uri
import android.view.ViewGroup
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.vividcinema.app.data.download.NativeDownloadJob
import com.vividcinema.app.data.download.NativeDownloadRepository
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun NativeDownloadsScreen(repository: NativeDownloadRepository, onPlay: (String, String) -> Unit) {
    var refresh by remember { mutableIntStateOf(0) }
    val jobs = remember(refresh) { repository.jobs() }
    val scope = rememberCoroutineScope()
    val folderPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) { runCatching { repository.setDestination(uri) }; refresh++ }
    }
    LaunchedEffect(Unit) {
        while (true) { delay(1500); refresh++ }
    }
    Column(Modifier.fillMaxSize().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Downloads & offline", style = MaterialTheme.typography.headlineSmall)
        Text("Downloads only appear when a provider explicitly authorizes an offline file source. Vivid's third-party embed players are streaming-only and are not converted into download links.",
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        Text("Storage: " + (repository.destination()?.lastPathSegment ?: "Private Vivid storage"),
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { folderPicker.launch(repository.destination()) }) { Text("Choose folder") }
            OutlinedButton(onClick = { repository.usePrivateStorage(); refresh++ }) { Text("Private storage") }
        }
        Text("Download queue · " + jobs.size, style = MaterialTheme.typography.titleMedium)
        if (jobs.isEmpty()) {
            Text("No downloads yet. When an authorized offline source is available, it will appear here.",
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(jobs, key = { it.id }) { job ->
                    DownloadJobRow(job, onPause = { repository.pause(job.id); refresh++ },
                        onResume = { repository.resume(job.id); refresh++ },
                        onDelete = { repository.delete(job.id); refresh++ },
                        onPlay = { job.localUri?.let { onPlay(it, job.title) } })
                }
            }
        }
    }
}

@Composable
private fun DownloadJobRow(job: NativeDownloadJob, onPause: () -> Unit, onResume: () -> Unit, onDelete: () -> Unit, onPlay: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(job.title, style = MaterialTheme.typography.titleSmall)
        Text(job.status.replaceFirstChar { it.uppercase() } + " · " + job.progress + "%",
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
        LinearProgressIndicator(progress = { job.progress / 100f }, modifier = Modifier.fillMaxWidth())
        job.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            when (job.status) {
                "completed" -> Button(onClick = onPlay) { Text("Play offline") }
                "downloading", "queued" -> OutlinedButton(onClick = onPause) { Text("Pause") }
                "paused", "failed" -> Button(onClick = onResume) { Text("Resume") }
            }
            OutlinedButton(onClick = onDelete) { Text("Remove") }
        }
    }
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
    androidx.activity.compose.BackHandler { onBack() }
    androidx.compose.runtime.DisposableEffect(player) { onDispose { player.release() } }
    Column(Modifier.fillMaxSize()) {
        Button(onClick = onBack, modifier = Modifier.padding(12.dp)) { Text("Back to downloads") }
        Text(title, modifier = Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.titleMedium)
        AndroidView(factory = { ctx ->
            PlayerView(ctx).apply { this.player = player; layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) }
        }, modifier = Modifier.fillMaxWidth().weight(1f))
    }
}
