package com.vividcinema.app.ui

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.offline.Download
import com.vividcinema.app.data.download.NativeAdaptiveDownloadRuntime
import java.io.IOException
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import com.vividcinema.app.data.download.NativeDownloadJob
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.download.NativeTorrentEngine
import com.vividcinema.app.data.download.NativeTransferCrashGuard
import com.vividcinema.app.data.download.adaptiveCacheKey
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.security.MessageDigest
import java.util.Locale

@OptIn(UnstableApi::class)
@Composable
fun NativeDownloadsScreen(repository: NativeDownloadRepository, profileId: String, onPlay: (String, String) -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    var refresh by remember { mutableIntStateOf(0) }
    // Recovery diagnostics can be captured asynchronously during app startup.
    // Refresh this value with the same lightweight poll used for transfer status.
    val crashReport = remember(refresh) { NativeTransferCrashGuard.diagnosticReport(context) }
    var exportMessage by remember { mutableStateOf<String?>(null) }
    var selectedFilter by remember { mutableStateOf("all") }
    val scope = rememberCoroutineScope()
    val runDownloadAction: (suspend () -> Unit) -> Unit = { action ->
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { action() } }
                .onFailure { exportMessage = it.message ?: "The download action could not be completed." }
            refresh++
        }
    }
    var jobs by remember { mutableStateOf(emptyList<NativeDownloadJob>()) }
    var torrentJobs by remember { mutableStateOf(emptyList<NativeTorrentEngine.TransferSnapshot>()) }
    var adaptiveJobs by remember { mutableStateOf(emptyList<com.vividcinema.app.data.download.AdaptiveDownloadSnapshot>()) }
    LaunchedEffect(refresh, profileId) {
        // Torrent JNI status calls, WorkManager queries and database reads must not run
        // during Compose composition on Android's main thread.
        val snapshot = withContext(Dispatchers.IO) {
            Triple(
                runCatching { repository.jobs(profileId) }.getOrDefault(emptyList()),
                runCatching { repository.torrentJobs(profileId) }.getOrDefault(emptyList()),
                runCatching { repository.adaptiveJobs().filter { it.profileId == profileId } }.getOrDefault(emptyList())
            )
        }
        jobs = snapshot.first
        torrentJobs = snapshot.second
        adaptiveJobs = snapshot.third
    }
    val folderPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) runDownloadAction { repository.setDestination(uri) }
    }
    // The transfer monitor polls independently; keep UI refreshes light on JNI and low-memory phones.
    LaunchedEffect(Unit) { while (true) { delay(2500); refresh++ } }
    val completed = jobs.count { it.status == "completed" } + torrentJobs.count { it.status == "completed" } + adaptiveJobs.count { it.state == Download.STATE_COMPLETED }
    val active = jobs.count { it.status == "downloading" || it.status == "queued" } +
        torrentJobs.count { it.status in setOf("downloading", "queued", "preparing", "verifying") } + adaptiveJobs.count { it.state == Download.STATE_DOWNLOADING || it.state == Download.STATE_QUEUED || it.state == Download.STATE_RESTARTING }
    Column(Modifier.fillMaxSize()
        .background(Brush.verticalGradient(listOf(Color(0xFF111823), Color(0xFF080B11), Color(0xFF121720))))
        .padding(horizontal = 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = onBack, modifier = Modifier.height(42.dp)) { Text("Back") }
            Column(Modifier.weight(1f)) {
                Text("My Downloads", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text("$completed saved · $active in progress", color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.labelMedium)
            }
            Surface(shape = RoundedCornerShape(50), color = Color.White.copy(alpha = .075f),
                border = BorderStroke(1.dp, Color.White.copy(alpha = .13f))) {
                Text("ON DEVICE", modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp),
                    style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary)
            }
        }
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF171D26).copy(alpha = .84f)),
            shape = RoundedCornerShape(22.dp),
            border = BorderStroke(1.dp, Brush.linearGradient(listOf(Color.White.copy(alpha = .22f), Color.White.copy(alpha = .045f), Color.White.copy(alpha = .12f)))),
            elevation = CardDefaults.cardElevation(defaultElevation = 8.dp)) {
            Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { folderPicker.launch(repository.destination()) }) { Text("Choose folder") }
                OutlinedButton(onClick = { runDownloadAction { repository.usePrivateStorage() } }) { Text("Device storage") }
            }
        }
        Text("Saved to " + (repository.destination()?.lastPathSegment ?: "Vivid device storage"),
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (selectedFilter == "all") Button(onClick = { selectedFilter = "all" }, modifier = Modifier.weight(1f)) { Text("All") }
            else OutlinedButton(onClick = { selectedFilter = "all" }, modifier = Modifier.weight(1f)) { Text("All") }
            if (selectedFilter == "active") Button(onClick = { selectedFilter = "active" }, modifier = Modifier.weight(1f)) { Text("In progress") }
            else OutlinedButton(onClick = { selectedFilter = "active" }, modifier = Modifier.weight(1f)) { Text("In progress") }
            if (selectedFilter == "offline") Button(onClick = { selectedFilter = "offline" }, modifier = Modifier.weight(1f)) { Text("Offline") }
            else OutlinedButton(onClick = { selectedFilter = "offline" }, modifier = Modifier.weight(1f)) { Text("Offline") }
        }
        if (!crashReport.isNullOrBlank()) {
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer.copy(alpha = .35f)),
                shape = RoundedCornerShape(16.dp)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Previous app interruption detected", fontWeight = FontWeight.SemiBold)
                    Text("A diagnostic report is available to help identify the exact Android crash. Review it before sharing.",
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedButton(onClick = {
                        val send = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_SUBJECT, "Vivid Cinema Android crash diagnostics")
                            putExtra(Intent.EXTRA_TEXT, crashReport)
                        }
                        runCatching { context.startActivity(Intent.createChooser(send, "Share crash diagnostics")) }
                            .onFailure { exportMessage = it.message ?: "Could not open the share sheet." }
                    }) { Text("Share crash diagnostics") }
                }
            }
        }
        exportMessage?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall) }
        val visibleJobs = when (selectedFilter) {
            "active" -> jobs.filter { it.status in setOf("downloading", "queued") }
            "offline" -> jobs.filter { it.status == "completed" }
            else -> jobs
        }
        val visibleTorrentJobs = when (selectedFilter) {
            "active" -> torrentJobs.filter { it.status in setOf("downloading", "queued", "preparing", "verifying") }
            "offline" -> torrentJobs.filter { it.status == "completed" }
            else -> torrentJobs
        }
        val visibleAdaptiveJobs = when (selectedFilter) {
            "active" -> adaptiveJobs.filter { it.state in setOf(Download.STATE_DOWNLOADING, Download.STATE_QUEUED, Download.STATE_RESTARTING) }
            "offline" -> adaptiveJobs.filter { it.state == Download.STATE_COMPLETED }
            else -> adaptiveJobs
        }
        if (visibleJobs.isEmpty() && visibleTorrentJobs.isEmpty() && visibleAdaptiveJobs.isEmpty()) {
            Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        when (selectedFilter) {
                            "active" -> "Nothing downloading right now"
                            "offline" -> "No saved videos yet"
                            else -> "Your next movie night starts here"
                        },
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        when (selectedFilter) {
                            "active" -> "Choose a title and start a download to see progress here."
                            "offline" -> "Completed downloads will appear here, ready to watch offline."
                            else -> "Titles you save for offline viewing will appear here."
                        },
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            LazyColumn(Modifier.fillMaxWidth().weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(visibleJobs, key = { "direct-" + it.id }) { job ->
                    DownloadJobRow(job,
                        onPause = { runDownloadAction { repository.pause(job.id, profileId) } },
                        onResume = { runDownloadAction { repository.resume(job.id, profileId) } },
                        onDelete = { runDownloadAction { repository.delete(job.id, profileId) } },
                        onPlay = { job.localUri?.let { onPlay(it, job.title) } })
                }
                items(visibleAdaptiveJobs, key = { "adaptive-" + it.id }) { job ->
                    AdaptiveDownloadRow(
                        title = job.title,
                        state = job.state,
                        percent = job.percent,
                        onPause = { runDownloadAction { repository.pauseAdaptive(job.id, profileId) } },
                        onResume = { runDownloadAction { repository.resumeAdaptive(job.id, profileId) } },
                        onDelete = { runDownloadAction { repository.deleteAdaptive(job.id, profileId) } },
                        onPlay = {
                            val prefix = if (job.mimeType.contains("dash", true)) "adaptive-dash:" else "adaptive-hls:"
                            onPlay(prefix + job.id + "|" + job.uri.toString(), job.title)
                        }
                    )
                }
                items(visibleTorrentJobs, key = { "release-" + it.id }) { job ->
                    TorrentDownloadRow(
                        job = job,
                        onSelectFiles = { selected -> runDownloadAction { repository.selectTorrentFiles(job.id, profileId, selected) } },
                        onPause = { runDownloadAction { repository.pauseTorrent(job.id, profileId) } },
                        onResume = { runDownloadAction { repository.resumeTorrent(job.id, profileId) } },
                        onDelete = { runDownloadAction { repository.deleteTorrent(job.id, profileId) } },
                        onPlay = onPlay,
                        showExport = repository.destination() != null,
                        onExport = { fileIndex ->
                            scope.launch {
                                exportMessage = null
                                runCatching { withContext(Dispatchers.IO) { repository.exportTorrentFile(profileId, job.id, fileIndex) } }
                                    .onSuccess { exportMessage = "A verified copy was saved to your selected folder." }
                                    .onFailure { exportMessage = it.message ?: "The video could not be copied to your folder." }
                                refresh++
                            }
                        }
                    )
                }
            }
        }
    }
}


@Composable
private fun TorrentDownloadRow(
    job: NativeTorrentEngine.TransferSnapshot,
    onSelectFiles: (Set<Int>) -> Unit,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onDelete: () -> Unit,
    onPlay: (String, String) -> Unit,
    showExport: Boolean,
    onExport: (Int) -> Unit
) {
    Card(shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF171D26).copy(alpha = .82f)),
        border = BorderStroke(1.dp, Brush.linearGradient(listOf(Color.White.copy(alpha = .2f), Color.White.copy(alpha = .035f), Color.White.copy(alpha = .1f)))),
        elevation = CardDefaults.cardElevation(defaultElevation = 9.dp)) {
        Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Surface(Modifier.width(54.dp).height(72.dp), shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant) {
                    Box(contentAlignment = Alignment.Center) {
                        Text("V", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.Black)
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(job.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(downloadStatusLabel(job.status), style = MaterialTheme.typography.labelMedium,
                        color = if (job.status == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                    if (job.totalBytes > 0L) Text(formatBytes(job.downloadedBytes) + " of " + formatBytes(job.totalBytes),
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (job.downloadBytesPerSecond > 0L) Text(formatBytes(job.downloadBytesPerSecond) + "/s",
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (job.status in setOf("preparing", "verifying", "downloading")) {
                        Text("${job.connectedPeers} peers · ${job.seedCount} seeders",
                            style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                if (job.status in setOf("downloading", "completed")) {
                    Text("${job.progress}%", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                }
            }
            LinearProgressIndicator(progress = { job.progress / 100f }, modifier = Modifier.fillMaxWidth(),
                color = MaterialTheme.colorScheme.primary, trackColor = MaterialTheme.colorScheme.surfaceVariant)
            job.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            job.files.filter { it.isVideo }.forEach { file ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(
                        checked = file.selected,
                        enabled = job.status != "completed",
                        onCheckedChange = { checked ->
                            val selected = job.files.filter { it.isVideo && it.selected }.map { it.index }.toMutableSet()
                            if (checked) selected.add(file.index) else selected.remove(file.index)
                            if (selected.isNotEmpty()) onSelectFiles(selected)
                        }
                    )
                    Column(Modifier.weight(1f)) {
                        Text(file.name.substringAfterLast('/'), style = MaterialTheme.typography.bodySmall, maxLines = 1)
                        Text(formatBytes(file.downloadedBytes) + " of " + formatBytes(file.sizeBytes),
                            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                    }
                    if (job.status == "completed" && file.selected && file.localUri.isNotBlank() && file.downloadedBytes >= file.sizeBytes) {
                        TextButton(onClick = { onPlay(file.localUri, job.title) }) { Text("Play") }
                        if (showExport) TextButton(onClick = { onExport(file.index) }) { Text("Copy to folder") }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                when (job.status) {
                    "completed" -> Text("Saved on this device", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                    "downloading", "queued", "preparing", "verifying" -> OutlinedButton(onClick = onPause) { Text("Pause") }
                    "paused", "failed" -> Button(onClick = onResume) { Text(if (job.status == "failed") "Try again" else "Resume") }
                }
                Spacer(Modifier.weight(1f))
                OutlinedButton(onClick = onDelete) { Text("Remove") }
            }
        }
    }
}

@Composable
private fun DownloadJobRow(job: NativeDownloadJob, onPause: () -> Unit, onResume: () -> Unit,
    onDelete: () -> Unit, onPlay: () -> Unit) {
    Card(shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF171D26).copy(alpha = .82f)),
        border = BorderStroke(1.dp, Brush.linearGradient(listOf(Color.White.copy(alpha = .2f), Color.White.copy(alpha = .035f), Color.White.copy(alpha = .1f)))),
        elevation = CardDefaults.cardElevation(defaultElevation = 9.dp)) {
        Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Surface(Modifier.width(54.dp).height(72.dp), shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant) {
                    Box(contentAlignment = Alignment.Center) {
                        Text("V", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.Black)
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(job.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(downloadStatusLabel(job.status), style = MaterialTheme.typography.labelMedium,
                        color = if (job.status == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                    if (job.totalBytes > 0L) Text(formatBytes(job.downloadedBytes) + " of " + formatBytes(job.totalBytes),
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (job.status in setOf("downloading", "completed")) {
                    Text("${job.progress}%", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                }
            }
            LinearProgressIndicator(progress = { job.progress / 100f }, modifier = Modifier.fillMaxWidth(),
                color = MaterialTheme.colorScheme.primary, trackColor = MaterialTheme.colorScheme.surfaceVariant)
            job.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                when (job.status) {
                    "completed" -> Button(onClick = onPlay) { Text("Play now") }
                    "downloading", "queued" -> OutlinedButton(onClick = onPause) { Text("Pause") }
                    "paused", "failed" -> Button(onClick = onResume) { Text(if (job.status == "failed") "Try again" else "Resume") }
                }
                Spacer(Modifier.weight(1f))
                OutlinedButton(onClick = onDelete) { Text("Remove") }
            }
        }
    }
}

private fun downloadStatusLabel(status: String): String = when (status) {
    "queued" -> "Waiting to download"
    "preparing" -> "Preparing your download"
    "verifying" -> "Checking saved progress"
    "downloading" -> "Downloading"
    "paused" -> "Paused"
    "completed" -> "Ready to watch offline"
    "failed" -> "Download interrupted"
    "cancelled" -> "Cancelled"
    else -> "Preparing download"
}

private fun formatBytes(bytes: Long): String {
    if (bytes < 1024L) return "$bytes B"
    val units = listOf("KB", "MB", "GB", "TB")
    var value = bytes.toDouble()
    var unit = -1
    while (value >= 1024.0 && unit < units.lastIndex) { value /= 1024.0; unit++ }
    return String.format(Locale.US, "%.1f %s", value, units[unit])
}

@OptIn(UnstableApi::class)
@Composable
fun NativeOfflinePlayerScreen(uri: String, title: String, profileId: String = "default", onBack: () -> Unit) {
    val context = LocalContext.current
    val activity = context.findActivity()
    val adaptiveHlsOffline = uri.startsWith("adaptive-hls:")
    val adaptiveDashOffline = uri.startsWith("adaptive-dash:")
    val adaptiveOffline = adaptiveHlsOffline || adaptiveDashOffline
    val adaptivePayload = when {
        adaptiveHlsOffline -> uri.removePrefix("adaptive-hls:")
        adaptiveDashOffline -> uri.removePrefix("adaptive-dash:")
        else -> ""
    }
    val adaptiveDownloadId = adaptivePayload.substringBefore('|')
        .takeIf { it.startsWith("vivid-adaptive-") }
    val playbackUri = if (adaptiveDownloadId != null) adaptivePayload.substringAfter('|') else if (adaptiveOffline) adaptivePayload else uri
    val preferences = remember(profileId) { context.getSharedPreferences("vivid-offline-playback", Context.MODE_PRIVATE) }
    val positionKey = remember(uri, profileId) { "position_" + digest("$profileId|$uri") }
    val subtitleKey = remember(uri, profileId) { "subtitle_" + positionKey }
    val speedKey = remember(uri, profileId) { "speed_" + positionKey }
    var externalSubtitleUri by remember(uri, profileId) {
        mutableStateOf(preferences.getString(subtitleKey, null))
    }
    val subtitlePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { picked ->
        if (picked != null) {
            runCatching {
                context.contentResolver.takePersistableUriPermission(picked, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            preferences.edit().putString(subtitleKey, picked.toString()).apply()
            externalSubtitleUri = picked.toString()
        }
    }
    val trackSelector = remember(uri, externalSubtitleUri, profileId) { DefaultTrackSelector(context) }
    val player = remember(uri, externalSubtitleUri, profileId) {
        val builder = ExoPlayer.Builder(context).setTrackSelector(trackSelector)
        if (adaptiveOffline) {
            val cacheFactory = CacheDataSource.Factory()
                .setCache(NativeAdaptiveDownloadRuntime.cacheForPlayback(context))
                .setCacheKeyFactory { spec ->
                    if (adaptiveDownloadId != null) {
                        adaptiveCacheKey(profileId, adaptiveDownloadId, spec.key ?: spec.uri.toString())
                    } else {
                        spec.key ?: spec.uri.toString()
                    }
                }
                .setUpstreamDataSourceFactory(DataSource.Factory { throw IOException("Offline stream cache miss.") })
                .setFlags(CacheDataSource.FLAG_BLOCK_ON_CACHE)
            builder.setMediaSourceFactory(DefaultMediaSourceFactory(cacheFactory))
        }
        builder.build().apply {
            val mediaBuilder = MediaItem.Builder().setUri(Uri.parse(playbackUri))
            if (adaptiveOffline) {
                val lower = playbackUri.lowercase()
                if (adaptiveDashOffline || lower.contains(".mpd")) mediaBuilder.setMimeType(MimeTypes.APPLICATION_MPD)
                else if (adaptiveHlsOffline || lower.contains(".m3u8")) mediaBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
            }
            val mediaItem = mediaBuilder
            externalSubtitleUri?.let { subtitle ->
                val mimeType = subtitleMimeType(context, Uri.parse(subtitle))
                val configuration = MediaItem.SubtitleConfiguration.Builder(Uri.parse(subtitle))
                    .setMimeType(mimeType)
                    .setLanguage("und")
                    .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                    .build()
                mediaItem.setSubtitleConfigurations(listOf(configuration))
            }
            setMediaItem(mediaItem.build())
            setPlaybackSpeed(preferences.getFloat(speedKey, 1f))
            prepare()
            playWhenReady = true
        }
    }
    var position by remember(uri) { mutableIntStateOf(0) }
    var duration by remember(uri) { mutableIntStateOf(0) }
    var isPlaying by remember(uri) { mutableStateOf(true) }
    var speed by remember(uri, profileId) { mutableFloatStateOf(preferences.getFloat(speedKey, 1f)) }
    var seeking by remember(uri) { mutableStateOf(false) }
    var seekValue by remember(uri) { mutableFloatStateOf(0f) }
    var fullscreen by remember { mutableStateOf(false) }
    var speedMenu by remember { mutableStateOf(false) }
    var playbackError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(player) {
        val saved = preferences.getLong(positionKey, 0L)
        if (saved > 5_000L) player.seekTo(saved)
        while (true) {
            position = player.currentPosition.coerceAtLeast(0L).toInt()
            duration = player.duration.takeIf { it > 0 }?.toInt() ?: 0
            isPlaying = player.isPlaying
            if (!seeking) seekValue = position.toFloat()
            preferences.edit().putLong(positionKey, player.currentPosition.coerceAtLeast(0L)).apply()
            delay(500)
        }
    }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                playbackError = error.localizedMessage ?: "This downloaded video could not be played."
            }
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) {
                    preferences.edit().remove(positionKey).apply()
                }
            }
        }
        player.addListener(listener)
        onDispose {
            preferences.edit().putLong(positionKey, player.currentPosition.coerceAtLeast(0L)).apply()
            player.removeListener(listener)
            player.release()
        }
    }
    DisposableEffect(fullscreen, activity) {
        val window = activity?.window
        if (window != null) {
            WindowCompat.setDecorFitsSystemWindows(window, !fullscreen)
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            if (fullscreen) controller.hide(WindowInsetsCompat.Type.systemBars())
            else controller.show(WindowInsetsCompat.Type.systemBars())
        }
        onDispose {
            if (window != null) {
                WindowCompat.setDecorFitsSystemWindows(window, true)
                WindowCompat.getInsetsController(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }
    BackHandler(enabled = true) { if (fullscreen) fullscreen = false else onBack() }

    Column(Modifier.fillMaxSize().background(Color.Black)) {
        if (!fullscreen) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("VIVID CINEMA", color = Color.White.copy(alpha = .72f),
                        style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                    Text(title, color = Color.White, style = MaterialTheme.typography.titleMedium, maxLines = 1)
                }
                IconButton(onClick = { fullscreen = true }) {
                    Text("FULL", color = Color.White, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        Box(Modifier.fillMaxWidth().weight(1f)) {
            AndroidView(factory = { ctx ->
                PlayerView(ctx).apply {
                    this.player = player
                    useController = false
                    resizeMode = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FIT
                    setOnClickListener { fullscreen = !fullscreen }
                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                }
            }, update = {
                it.player = player
                it.setOnClickListener { fullscreen = !fullscreen }
            }, modifier = Modifier.fillMaxSize())

            if (!isPlaying) {
                // The paused state becomes a cinematic intermission rather than a
                // frozen frame. Playback state drives visibility, so Play clears it.
                Box(
                    Modifier.fillMaxSize().background(
                        Brush.verticalGradient(
                            listOf(Color(0xFF080A0F), Color(0xFF171923), Color(0xFF050609))
                        )
                    ),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        Modifier.fillMaxWidth().padding(horizontal = 30.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        Text(
                            "NOW PAUSED",
                            color = Color(0xFFC7FF55),
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = androidx.compose.ui.unit.TextUnit(3f, androidx.compose.ui.unit.TextUnitType.Sp)
                        )
                        Text(
                            title,
                            color = Color.White,
                            style = MaterialTheme.typography.displaySmall.copy(
                                fontFamily = androidx.compose.ui.text.font.FontFamily.Serif,
                                fontWeight = FontWeight.Bold
                            ),
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                            maxLines = 3
                        )
                        Box(Modifier.width(42.dp).height(2.dp).background(Color(0xFFC7FF55)))
                        Text(
                            "V I V I D   C I N E M A",
                            color = Color.White.copy(alpha = .58f),
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }
        if (!fullscreen) {
            playbackError?.let { message ->
                Text(message, color = Color(0xFFFF8A80), modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp))
            }
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Slider(value = if (seeking) seekValue else position.toFloat(),
                onValueChange = { seeking = true; seekValue = it },
                onValueChangeFinished = { player.seekTo(seekValue.toLong()); seeking = false },
                valueRange = 0f..duration.coerceAtLeast(1).toFloat())
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(formatTime(position.toLong()), color = Color.White.copy(alpha = .7f), style = MaterialTheme.typography.labelSmall)
                Text(formatTime(duration.toLong()), color = Color.White.copy(alpha = .7f), style = MaterialTheme.typography.labelSmall)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { player.seekTo((player.currentPosition - 10_000L).coerceAtLeast(0L)) }) {
                    Text("−10", color = Color.White, fontWeight = FontWeight.Bold)
                }
                Button(onClick = { if (player.isPlaying) player.pause() else player.play() }) {
                    Text(if (isPlaying) "Pause" else "Play")
                }
                IconButton(onClick = {
                    val end = player.duration.takeIf { it > 0 } ?: Long.MAX_VALUE
                    player.seekTo((player.currentPosition + 30_000L).coerceAtMost(end))
                }) { Text("+30", color = Color.White, fontWeight = FontWeight.Bold) }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Box {
                    OutlinedButton(onClick = { speedMenu = true }) { Text("${speed}×") }
                    DropdownMenu(expanded = speedMenu, onDismissRequest = { speedMenu = false }) {
                        listOf(0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f).forEach { value ->
                            DropdownMenuItem(text = { Text("${value}×") }, onClick = {
                                speed = value
                                preferences.edit().putFloat(speedKey, value).apply()
                                player.setPlaybackSpeed(value)
                                speedMenu = false
                            })
                        }
                    }
                }
                OutlinedButton(onClick = {
                    TrackSelectionDialogBuilder(context, "Audio", player, C.TRACK_TYPE_AUDIO).build().show()
                }) { Text("Audio") }
                OutlinedButton(onClick = {
                    TrackSelectionDialogBuilder(context, "Subtitles", player, C.TRACK_TYPE_TEXT).build().show()
                }) { Text("Subtitles") }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                OutlinedButton(onClick = { subtitlePicker.launch(arrayOf("text/*", "application/octet-stream")) }) {
                    Text(if (externalSubtitleUri == null) "Load subtitle file" else "Change subtitle file")
                }
                OutlinedButton(onClick = onBack) { Text("Done") }
            }
                Text("Playback progress is saved on this profile for your next visit.",
                    color = Color.White.copy(alpha = .58f), style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

private fun subtitleMimeType(context: Context, uri: Uri): String {
    val displayName = runCatching {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0).orEmpty() else ""
        }.orEmpty()
    }.getOrDefault("")
    return when (displayName.substringAfterLast('.', "").lowercase()) {
        "srt" -> MimeTypes.APPLICATION_SUBRIP
        "vtt" -> MimeTypes.TEXT_VTT
        "ass", "ssa" -> MimeTypes.TEXT_SSA
        else -> MimeTypes.TEXT_UNKNOWN
    }
}

private fun formatTime(milliseconds: Long): String {
    val seconds = (milliseconds.coerceAtLeast(0L) / 1000L).toInt()
    val hours = seconds / 3600
    val minutes = (seconds % 3600) / 60
    val remainder = seconds % 60
    return if (hours > 0) String.format(Locale.US, "%d:%02d:%02d", hours, minutes, remainder)
    else String.format(Locale.US, "%d:%02d", minutes, remainder)
}

private fun digest(value: String): String = MessageDigest.getInstance("SHA-256")
    .digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is android.content.ContextWrapper -> baseContext.findActivity()
    else -> null
}
