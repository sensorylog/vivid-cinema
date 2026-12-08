package com.vividcinema.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.offline.Download

@OptIn(UnstableApi::class)
@Composable
fun AdaptiveDownloadRow(
    title: String,
    state: Int,
    percent: Int,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onDelete: () -> Unit,
    onPlay: () -> Unit
) {
    val complete = state == Download.STATE_COMPLETED
    val label = when (state) {
        Download.STATE_COMPLETED -> "Ready offline"
        Download.STATE_DOWNLOADING -> "Downloading"
        Download.STATE_QUEUED -> "Queued"
        Download.STATE_STOPPED -> "Paused"
        Download.STATE_FAILED -> "Download failed"
        Download.STATE_REMOVING -> "Removing"
        Download.STATE_RESTARTING -> "Preparing"
        else -> "Preparing"
    }
    Card(shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF171D26).copy(alpha = .82f)),
        border = BorderStroke(1.dp, Brush.linearGradient(listOf(Color.White.copy(alpha = .2f), Color.White.copy(alpha = .035f), Color.White.copy(alpha = .1f)))),
        elevation = CardDefaults.cardElevation(defaultElevation = 9.dp)) {
        Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            LinearProgressIndicator(progress = { percent / 100f }, modifier = Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (complete) TextButton(onClick = onPlay) { Text("Play offline") }
                else if (state == Download.STATE_STOPPED || state == Download.STATE_FAILED) TextButton(onClick = onResume) { Text("Resume") }
                else TextButton(onClick = onPause) { Text("Pause") }
                TextButton(onClick = onDelete) { Text("Remove") }
            }
        }
    }
}
