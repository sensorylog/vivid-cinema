package com.vividcinema.app.ui

import android.util.Base64
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import coil.compose.AsyncImage
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.vividcinema.app.data.profile.NativeProfile
import com.vividcinema.app.data.profile.NativeProfileRepository
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import com.vividcinema.app.data.profile.ProfileApiException

@Composable
fun ProfileChooserScreen(repository: NativeProfileRepository, onSelected: (NativeProfile) -> Unit, onSignOut: () -> Unit) {
    var profiles by remember { mutableStateOf<List<NativeProfile>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var retryUntilMs by remember { mutableStateOf(0L) }
    var retrySeconds by remember { mutableStateOf(0) }
    var pinProfile by remember { mutableStateOf<NativeProfile?>(null) }
    var pin by remember { mutableStateOf("") }
    var pinResetMessage by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    suspend fun loadProfiles() {
        loading = true
        error = null
        try {
            profiles = repository.fetchProfiles()
        } catch (exception: Exception) {
            val retryAfter = (exception as? ProfileApiException)?.retryAfterMs ?: 0L
            if (retryAfter > 0L) {
                retryUntilMs = System.currentTimeMillis() + retryAfter
                error = "For your security, wait " + ((retryAfter + 999) / 1000) + " seconds before trying again."
            } else {
                error = exception.message ?: "Vivid profiles could not be loaded."
            }
        } finally {
            loading = false
        }
    }

    LaunchedEffect(repository) { loadProfiles() }
    LaunchedEffect(retryUntilMs) {
        while (retryUntilMs > System.currentTimeMillis()) {
            retrySeconds = ((retryUntilMs - System.currentTimeMillis() + 999) / 1000).toInt()
            delay(1000)
        }
        retrySeconds = 0
    }
    val availableProfiles = if (repository.migrationComplete) profiles else profiles.filter { it.isOwner }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(26.dp),
        verticalArrangement = Arrangement.Center
    ) {
        Text("VIVID", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.height(8.dp))
        Text("Who's watching?", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Text("Choose the profile you want to use. Vivid checks its security session before opening your personal space.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (!repository.migrationComplete && !loading) {
            Spacer(Modifier.height(8.dp))
            Text("First, open your Main Profile. Vivid will securely copy your existing website library into its profile storage. Your original data is kept untouched.", color = MaterialTheme.colorScheme.primary)
        }
        Spacer(Modifier.height(24.dp))

        when {
            loading -> Text("Loading your profiles…", color = MaterialTheme.colorScheme.onSurfaceVariant)
            error != null -> {
                Text(error!!, color = Color(0xFFFF9B9B))
                Spacer(Modifier.height(12.dp))
                Button(enabled = retrySeconds == 0, onClick = { scope.launch { loadProfiles() } }) { Text(if (retrySeconds > 0) "Try again in " + retrySeconds + "s" else "Try again") }
            }
            availableProfiles.isEmpty() -> {
                Text("No viewing profiles were returned for this account. Complete profile setup on Vivid first; we won't create or guess a profile on your behalf.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            else -> availableProfiles.forEach { profile ->
                Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                    Row(modifier = Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        val avatarModel: Any? = remember(profile.avatarData, profile.avatarUrl) {
                            if (profile.avatarData.startsWith("data:image/")) {
                                runCatching { Base64.decode(profile.avatarData.substringAfter(','), Base64.DEFAULT) }.getOrNull()
                            } else profile.avatarUrl.takeIf { it.isNotBlank() }
                        }
                        if (avatarModel != null) {
                            AsyncImage(model = avatarModel, contentDescription = "${profile.name} profile photo",
                                modifier = Modifier.size(58.dp).clip(CircleShape), contentScale = ContentScale.Crop)
                        } else {
                            Surface(modifier = Modifier.size(58.dp), shape = CircleShape, color = MaterialTheme.colorScheme.primaryContainer) {
                                androidx.compose.foundation.layout.Box(contentAlignment = androidx.compose.ui.Alignment.Center) {
                                    Text(profile.name.take(1).uppercase(), color = MaterialTheme.colorScheme.onPrimaryContainer,
                                        style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                        Column(Modifier.weight(1f)) {
                            Text(profile.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                            Text(
                                when {
                                    profile.isOwner -> "Main profile"
                                    profile.hasPin -> "PIN protected"
                                    else -> "Vivid profile"
                                },
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodySmall
                            )
                        }
                        Button(
                            enabled = !busy,
                            onClick = {
                                if (profile.hasPin) {
                                    pin = ""
                                    pinProfile = profile
                                } else {
                                    busy = true
                                    scope.launch {
                                        try {
                                            repository.selectProfile(profile)
                                            onSelected(profile)
                                        } catch (exception: Exception) {
                                            error = exception.message ?: "This profile could not be opened."
                                        } finally {
                                            busy = false
                                        }
                                    }
                                }
                            }
                        ) { Text(if (busy) "Opening…" else "Choose") }
                    }
                }
            }
        }
        if (error != null && !loading && availableProfiles.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            Text(error!!, color = Color(0xFFFF9B9B))
        }
        pinResetMessage?.let { Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 8.dp)) }
        TextButton(enabled = !busy, onClick = onSignOut, modifier = Modifier.padding(top = 12.dp)) { Text("Sign out of Vivid") }
    }

    val target = pinProfile
    if (target != null) {
        AlertDialog(
            onDismissRequest = { if (!busy) pinProfile = null },
            title = { Text("Enter profile PIN") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Enter the four-digit PIN for ${target.name}.")
                    OutlinedTextField(
                        value = pin,
                        onValueChange = { value -> if (value.length <= 4 && value.all(Char::isDigit)) pin = value },
                        singleLine = true,
                        label = { Text("4-digit PIN") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword)
                    )
                    TextButton(
                        enabled = !busy,
                        onClick = {
                            busy = true
                            error = null
                            scope.launch {
                                try {
                                    repository.resetPin(target.id)
                                    pinProfile = null
                                    pin = ""
                                    pinResetMessage = "The PIN was reset. Choose the profile again to continue."
                                    loadProfiles()
                                } catch (exception: Exception) {
                                    error = exception.message ?: "The PIN could not be reset."
                                } finally { busy = false }
                            }
                        }
                    ) { Text("Forgot PIN?") }
                    if (error != null) Text(error!!, color = Color(0xFFFF9B9B))
                }
            },
            confirmButton = {
                Button(
                    enabled = !busy && pin.length == 4,
                    onClick = {
                        busy = true
                        error = null
                        scope.launch {
                            try {
                                repository.selectProfile(target, pin)
                                onSelected(target)
                                pinProfile = null
                                pin = ""
                            } catch (exception: Exception) {
                                error = exception.message ?: "The PIN could not be verified."
                            } finally {
                                busy = false
                            }
                        }
                    }
                ) { Text(if (busy) "Verifying…" else "Unlock profile") }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { pinProfile = null; pin = ""; error = null }) { Text("Cancel") }
            }
        )
    }
}

@Composable
fun ProfileUnlockedScreen(profileId: String, onSwitchProfile: () -> Unit, onSignOut: () -> Unit) {
    Column(modifier = Modifier.fillMaxSize().padding(28.dp), verticalArrangement = Arrangement.Center) {
        Text("VIVID", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.height(12.dp))
        Text("Profile unlocked", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        Text(
            "Vivid has verified the server-issued profile session for “${profileId}”. The account and profile security boundary is active. The native discovery catalogue is the next app surface being connected.",
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(24.dp))
        Button(onClick = onSwitchProfile, modifier = Modifier.fillMaxWidth()) { Text("Switch profile") }
        TextButton(onClick = onSignOut) { Text("Sign out") }
    }
}
