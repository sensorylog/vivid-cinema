package com.vividcinema.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import com.vividcinema.app.data.profile.NativeProfile
import com.vividcinema.app.data.profile.NativeProfileRepository
import kotlinx.coroutines.launch

private enum class ProfileAction { CREATE, EDIT, PIN, REMOVE_PIN, DELETE }

@Composable
fun ProfileManagementScreen(activeProfile: NativeProfile, repository: NativeProfileRepository, onProfilesChanged: () -> Unit, onSignOut: () -> Unit = {}) {
    var profiles by remember { mutableStateOf<List<NativeProfile>>(emptyList()) }
    var selected by remember { mutableStateOf<NativeProfile?>(null) }
    var action by remember { mutableStateOf<ProfileAction?>(null) }
    var name by remember { mutableStateOf("") }
    var avatarId by remember { mutableStateOf("aurora") }
    var kids by remember { mutableStateOf(false) }
    var ageBand by remember { mutableStateOf("older") }
    var kidsSearchEnabled by remember { mutableStateOf(true) }
    var kidsAutoplayEnabled by remember { mutableStateOf(true) }
    var newPin by remember { mutableStateOf("") }
    var currentPin by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    suspend fun reload() { profiles = repository.fetchProfiles() }
    LaunchedEffect(activeProfile.id) { runCatching { reload() }.onFailure { error = it.message } }

    Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Manage profiles", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("Changes are saved to your Vivid account. Kids Mode and parent PIN rules are enforced by the server.",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (activeProfile.isKids) Text("Kids profiles can view their own profile settings but cannot manage household profiles.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (!activeProfile.isKids && activeProfile.isOwner && profiles.size < 5) {
            Button(onClick = { selected = null; action = ProfileAction.CREATE; name = ""; avatarId = "aurora"; kids = false; ageBand = "older"; kidsSearchEnabled = true; kidsAutoplayEnabled = true; error = null }) {
                Text("＋ Add profile")
            }
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        LazyColumn {
            items(profiles, key = { it.id }) { profile ->
                Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                    Text(profile.name + if (profile.isKids) " · Kids" else if (profile.isOwner) " · Main" else "",
                        style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    if (!activeProfile.isKids) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(onClick = {
                            selected = profile
                            name = profile.name
                            avatarId = profile.avatarId
                            ageBand = profile.kidsAgeBand.ifBlank { "older" }
                            kidsSearchEnabled = profile.kidsSearchEnabled
                            kidsAutoplayEnabled = profile.kidsAutoplayEnabled
                            action = ProfileAction.EDIT
                            error = null
                        }) { Text("Edit") }
                        TextButton(onClick = { selected = profile; currentPin = ""; newPin = ""; action = if (profile.hasPin) ProfileAction.PIN else ProfileAction.PIN; error = null }) { Text(if (profile.hasPin) "Change PIN" else "Set PIN") }
                        if (profile.hasPin) TextButton(onClick = { selected = profile; currentPin = ""; action = ProfileAction.REMOVE_PIN; error = null }) { Text("Remove PIN") }
                        if (!profile.isOwner) TextButton(onClick = { selected = profile; action = ProfileAction.DELETE; error = null }) { Text("Delete") }
                    }
                }
            }
        }
        TextButton(onClick = { scope.launch { runCatching { reload() }.onFailure { error = it.message }; onProfilesChanged() } }) { Text("Refresh profiles") }
        TextButton(onClick = onSignOut) { Text("Sign out of Vivid") }
    }

    if (action != null) {
        val target = selected
        AlertDialog(
            onDismissRequest = { if (!busy) { action = null; error = null } },
            title = { Text(when (action) {
                ProfileAction.CREATE -> "Create profile"
                ProfileAction.EDIT -> "Edit profile"
                ProfileAction.PIN -> if (target?.hasPin == true) "Change profile PIN" else "Set profile PIN"
                ProfileAction.REMOVE_PIN -> "Remove profile PIN"
                ProfileAction.DELETE -> "Delete profile"
                null -> ""
            }) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    when (action) {
                        ProfileAction.CREATE -> {
                            OutlinedTextField(name, { name = it }, label = { Text("Profile name") }, singleLine = true)
                            OutlinedTextField(avatarId, { avatarId = it }, label = { Text("Avatar ID (e.g. aurora, ember, nova)") }, singleLine = true)
                            if (activeProfile.isOwner) Row {
                                Checkbox(kids, { kids = it })
                                Text("Kids profile", modifier = Modifier.padding(top = 12.dp))
                            }
                            if (kids) {
                                Text("Age band")
                                Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                    listOf("little", "younger", "older", "teens").forEach { band ->
                                        TextButton(onClick = { ageBand = band }) {
                                            Text(if (ageBand == band) "✓ " + band else band)
                                        }
                                    }
                                }
                            }
                        }
                        ProfileAction.EDIT -> {
                            OutlinedTextField(name, { name = it }, label = { Text("Profile name") }, singleLine = true)
                            OutlinedTextField(avatarId, { avatarId = it }, label = { Text("Avatar ID") }, singleLine = true)
                            if (target?.isKids == true && activeProfile.isOwner) {
                                Text("Age band")
                                Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                    listOf("little", "younger", "older", "teens").forEach { band ->
                                        TextButton(onClick = { ageBand = band }) { Text(if (ageBand == band) "✓ " + band else band) }
                                    }
                                }
                                Row {
                                    Checkbox(kidsSearchEnabled, { kidsSearchEnabled = it })
                                    Text("Allow search", modifier = Modifier.padding(top = 12.dp))
                                }
                                Row {
                                    Checkbox(kidsAutoplayEnabled, { kidsAutoplayEnabled = it })
                                    Text("Allow autoplay", modifier = Modifier.padding(top = 12.dp))
                                }
                            }
                        }
                        ProfileAction.PIN -> {
                            if (target?.hasPin == true) OutlinedTextField(currentPin, { if (it.length <= 4 && it.all(Char::isDigit)) currentPin = it }, label = { Text("Current PIN") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), singleLine = true)
                            OutlinedTextField(newPin, { if (it.length <= 4 && it.all(Char::isDigit)) newPin = it }, label = { Text("New 4-digit PIN") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), singleLine = true)
                        }
                        ProfileAction.REMOVE_PIN -> OutlinedTextField(currentPin, { if (it.length <= 4 && it.all(Char::isDigit)) currentPin = it }, label = { Text("Current PIN") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), singleLine = true)
                        ProfileAction.DELETE -> Text("Delete " + (target?.name ?: "this profile") + "? Its saved library and profile data will also be removed. This cannot be undone.")
                        null -> Unit
                    }
                    error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                }
            },
            confirmButton = {
                Button(enabled = !busy && when (action) {
                    ProfileAction.CREATE -> name.isNotBlank() && avatarId.isNotBlank()
                    ProfileAction.EDIT -> name.isNotBlank() && avatarId.isNotBlank()
                    ProfileAction.PIN -> newPin.length == 4 && (target?.hasPin != true || currentPin.length == 4)
                    ProfileAction.REMOVE_PIN -> currentPin.length == 4
                    ProfileAction.DELETE -> true
                    null -> false
                }, onClick = {
                    busy = true
                    error = null
                    scope.launch {
                        try {
                            when (action) {
                                ProfileAction.CREATE -> repository.createProfile(name, avatarId, kids, ageBand)
                                ProfileAction.EDIT -> target?.let { repository.updateProfile(it, name, avatarId,
                                    kidsAgeBand = if (it.isKids && activeProfile.isOwner) ageBand else null,
                                    kidsSearchEnabled = if (it.isKids && activeProfile.isOwner) kidsSearchEnabled else null,
                                    kidsAutoplayEnabled = if (it.isKids && activeProfile.isOwner) kidsAutoplayEnabled else null) }
                                ProfileAction.PIN -> target?.let { repository.setPin(it, newPin, currentPin.takeIf { it.isNotBlank() }) }
                                ProfileAction.REMOVE_PIN -> target?.let { repository.removePin(it, currentPin) }
                                ProfileAction.DELETE -> target?.let { repository.deleteProfile(it.id) }
                                null -> Unit
                            }
                            reload()
                            onProfilesChanged()
                            action = null
                        } catch (e: Exception) { error = e.message ?: "The profile change failed." }
                        finally { busy = false }
                    }
                }) { Text(if (busy) "Saving…" else "Confirm") }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { action = null; error = null }) { Text("Cancel") } }
        )
    }
}
