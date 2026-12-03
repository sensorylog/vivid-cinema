package com.vividcinema.app.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import coil.compose.AsyncImage
import androidx.compose.ui.platform.LocalContext
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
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

private val PROFILE_AVATAR_IDS = listOf("aurora", "ember", "nebula", "eclipse", "nova", "prism", "orbit", "titan", "ripple", "halo", "flux", "onyx", "solstice", "comet", "vortex", "lumen")
private val KIDS_GENRES = listOf(
    "Action" to 28, "Adventure" to 12, "Animation" to 16, "Comedy" to 35,
    "Crime" to 80, "Documentary" to 99, "Drama" to 18, "Family" to 10751,
    "Fantasy" to 14, "History" to 36, "Horror" to 27, "Music" to 10402,
    "Mystery" to 9648, "Romance" to 10749, "Science fiction" to 878,
    "TV movie" to 10770, "Thriller" to 53, "War" to 10752, "Western" to 37
)

private enum class ProfileAction { CREATE, EDIT, PIN, REMOVE_PIN, DELETE }

@Composable
fun ProfileManagementScreen(activeProfile: NativeProfile, repository: NativeProfileRepository, onProfilesChanged: () -> Unit, onSignOut: () -> Unit = {}) {
    var profiles by remember { mutableStateOf<List<NativeProfile>>(emptyList()) }
    var selected by remember { mutableStateOf<NativeProfile?>(null) }
    var action by remember { mutableStateOf<ProfileAction?>(null) }
    var name by remember { mutableStateOf("") }
    var avatarId by remember { mutableStateOf("aurora") }
    var avatarUrl by remember { mutableStateOf("") }
    var avatarData by remember { mutableStateOf<String?>(null) }
    var kids by remember { mutableStateOf(false) }
    var ageBand by remember { mutableStateOf("older") }
    var kidsSearchEnabled by remember { mutableStateOf(true) }
    var kidsAutoplayEnabled by remember { mutableStateOf(true) }
    var blockedGenreIds by remember { mutableStateOf(setOf(27, 53, 80, 10752)) }
    var blockedTitlesText by remember { mutableStateOf("") }
    var allowUnrated by remember { mutableStateOf(false) }
    var movieRatingLimit by remember { mutableStateOf("PG") }
    var tvRatingLimit by remember { mutableStateOf("TV-PG") }
    var newPin by remember { mutableStateOf("") }
    var currentPin by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            busy = true
            error = null
            try {
                avatarData = compressNativeProfilePhoto(context, uri)
                avatarUrl = ""
            } catch (e: Exception) {
                error = e.message ?: "That photo could not be prepared."
            } finally { busy = false }
        }
    }
    val googlePhotoUrl = remember(repository) { repository.googleAccountPhotoUrl() }

    fun applyAgeBand(band: String) {
        ageBand = band
        val limits = when (band) {
            "little" -> "G" to "TV-Y"
            "younger" -> "PG" to "TV-Y7"
            "older" -> "PG" to "TV-PG"
            else -> "PG-13" to "TV-14"
        }
        movieRatingLimit = limits.first
        tvRatingLimit = limits.second
        allowUnrated = false
        kidsSearchEnabled = band != "little"
    }

    suspend fun reload() { profiles = repository.fetchProfiles(forceRefresh = true) }
    LaunchedEffect(activeProfile.id) { runCatching { reload() }.onFailure { error = it.message } }

    Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Manage profiles", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("Changes are saved to your Vivid account. Kids Mode and parent PIN rules are enforced by the server.",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (activeProfile.isKids) Text("Kids profiles can view their own profile settings but cannot manage household profiles.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (!activeProfile.isKids && activeProfile.isOwner && profiles.size < 5) {
            Button(onClick = { selected = null; action = ProfileAction.CREATE; name = ""; avatarId = "aurora"; avatarUrl = ""; avatarData = null; kids = false; ageBand = "older"; kidsSearchEnabled = true; kidsAutoplayEnabled = true; blockedGenreIds = setOf(27, 53, 80, 10752); blockedTitlesText = ""; allowUnrated = false; movieRatingLimit = "PG"; tvRatingLimit = "TV-PG"; error = null }) {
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
                            avatarUrl = profile.avatarUrl
                            avatarData = profile.avatarData.takeIf { it.isNotBlank() }
                            ageBand = profile.kidsAgeBand.ifBlank { "older" }
                            kidsSearchEnabled = profile.kidsSearchEnabled
                            kidsAutoplayEnabled = profile.kidsAutoplayEnabled
                            blockedGenreIds = profile.blockedGenreIds.toSet()
                            blockedTitlesText = profile.blockedTitles.joinToString(", ")
                            allowUnrated = profile.allowUnrated
                            movieRatingLimit = profile.movieRatingLimit
                            tvRatingLimit = profile.tvRatingLimit
                            kids = profile.isKids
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
                            Text("Choose your profile character")
                            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                PROFILE_AVATAR_IDS.forEach { id ->
                                    FilterChip(selected = avatarId == id, onClick = { avatarId = id }, label = { Text(id.replaceFirstChar(Char::uppercase)) })
                                }
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                TextButton(onClick = { photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { Text("Upload photo") }
                                if (googlePhotoUrl.isNotBlank()) TextButton(onClick = { avatarUrl = googlePhotoUrl; avatarData = "" }) { Text("Use Google photo") }
                                TextButton(onClick = { avatarUrl = ""; avatarData = "" }) { Text("Use character") }
                            }
                            val previewModel: Any? = remember(avatarData, avatarUrl) {
                                if (avatarData?.startsWith("data:image/") == true) {
                                    runCatching { Base64.decode(avatarData.substringAfter(','), Base64.DEFAULT) }.getOrNull()
                                } else avatarUrl.takeIf { it.isNotBlank() }
                            }
                            if (previewModel != null) {
                                AsyncImage(model = previewModel, contentDescription = "Profile photo preview",
                                    modifier = Modifier.fillMaxWidth().height(112.dp))
                                Text("Custom profile photo selected", color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            if (activeProfile.isOwner) Row {
                                Checkbox(kids, { kids = it })
                                Text("Kids profile", modifier = Modifier.padding(top = 12.dp))
                            }
                            if (kids) {
                                KidsPolicyEditor(
                                    ageBand = ageBand, onAgeBand = ::applyAgeBand,
                                    movieRatingLimit = movieRatingLimit, onMovieRating = { movieRatingLimit = it },
                                    tvRatingLimit = tvRatingLimit, onTvRating = { tvRatingLimit = it },
                                    blockedGenreIds = blockedGenreIds, onBlockedGenres = { blockedGenreIds = it },
                                    blockedTitlesText = blockedTitlesText, onBlockedTitles = { blockedTitlesText = it },
                                    allowUnrated = allowUnrated, onAllowUnrated = { allowUnrated = it },
                                    kidsSearchEnabled = kidsSearchEnabled, onKidsSearch = { kidsSearchEnabled = it },
                                    kidsAutoplayEnabled = kidsAutoplayEnabled, onKidsAutoplay = { kidsAutoplayEnabled = it }
                                )
                            }
                        }
                        ProfileAction.EDIT -> {
                            OutlinedTextField(name, { name = it }, label = { Text("Profile name") }, singleLine = true)
                            Text("Choose your profile character")
                            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                PROFILE_AVATAR_IDS.forEach { id ->
                                    FilterChip(selected = avatarId == id, onClick = { avatarId = id }, label = { Text(id.replaceFirstChar(Char::uppercase)) })
                                }
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                TextButton(onClick = { photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { Text("Upload photo") }
                                if (googlePhotoUrl.isNotBlank()) TextButton(onClick = { avatarUrl = googlePhotoUrl; avatarData = "" }) { Text("Use Google photo") }
                                TextButton(onClick = { avatarUrl = ""; avatarData = "" }) { Text("Use character") }
                            }
                            val previewModel = avatarData?.takeIf { it.isNotBlank() } ?: avatarUrl
                            if (previewModel.isNotBlank()) {
                                AsyncImage(model = previewModel, contentDescription = "Profile photo preview",
                                    modifier = Modifier.fillMaxWidth().height(112.dp))
                                Text("Custom profile photo selected", color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            if (activeProfile.isOwner && target?.isOwner != true) {
                                Row {
                                    Checkbox(kids, { checked ->
                                        kids = checked
                                        if (checked && target?.isKids != true) {
                                            applyAgeBand("older")
                                            blockedGenreIds = setOf(27, 53, 80, 10752)
                                            blockedTitlesText = ""
                                            allowUnrated = false
                                            kidsSearchEnabled = true
                                            kidsAutoplayEnabled = true
                                        }
                                    })
                                    Text("Kids profile", modifier = Modifier.padding(top = 12.dp))
                                }
                                if (kids) {
                                    KidsPolicyEditor(
                                        ageBand = ageBand, onAgeBand = ::applyAgeBand,
                                        movieRatingLimit = movieRatingLimit, onMovieRating = { movieRatingLimit = it },
                                        tvRatingLimit = tvRatingLimit, onTvRating = { tvRatingLimit = it },
                                        blockedGenreIds = blockedGenreIds, onBlockedGenres = { blockedGenreIds = it },
                                        blockedTitlesText = blockedTitlesText, onBlockedTitles = { blockedTitlesText = it },
                                        allowUnrated = allowUnrated, onAllowUnrated = { allowUnrated = it },
                                        kidsSearchEnabled = kidsSearchEnabled, onKidsSearch = { kidsSearchEnabled = it },
                                        kidsAutoplayEnabled = kidsAutoplayEnabled, onKidsAutoplay = { kidsAutoplayEnabled = it }
                                    )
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
                                ProfileAction.CREATE -> repository.createProfile(
                                    name, avatarId, kids, ageBand,
                                    kidsSearchEnabled = if (kids) kidsSearchEnabled else null,
                                    kidsAutoplayEnabled = if (kids) kidsAutoplayEnabled else null,
                                    blockedGenreIds = if (kids) blockedGenreIds.toList() else null,
                                    blockedTitles = if (kids) parseBlockedTitleIds(blockedTitlesText) else null,
                                    allowUnrated = if (kids) allowUnrated else null,
                                    movieRatingLimit = if (kids) movieRatingLimit else null,
                                    tvRatingLimit = if (kids) tvRatingLimit else null,
                                    avatarUrl = avatarUrl.takeIf { it.isNotBlank() },
                                    avatarData = avatarData
                                )
                                ProfileAction.EDIT -> target?.let { repository.updateProfile(it, name, avatarId,
                                    isKids = if (activeProfile.isOwner) kids else null,
                                    kidsAgeBand = if (kids && activeProfile.isOwner) ageBand else null,
                                    kidsSearchEnabled = if (kids && activeProfile.isOwner) kidsSearchEnabled else null,
                                    kidsAutoplayEnabled = if (kids && activeProfile.isOwner) kidsAutoplayEnabled else null,
                                    blockedGenreIds = if (kids && activeProfile.isOwner) blockedGenreIds.toList() else null,
                                    blockedTitles = if (kids && activeProfile.isOwner) parseBlockedTitleIds(blockedTitlesText) else null,
                                    allowUnrated = if (kids && activeProfile.isOwner) allowUnrated else null,
                                    movieRatingLimit = if (kids && activeProfile.isOwner) movieRatingLimit else null,
                                    tvRatingLimit = if (kids && activeProfile.isOwner) tvRatingLimit else null,
                                    avatarUrl = avatarUrl,
                                    avatarData = avatarData) }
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


@Composable
private fun KidsPolicyEditor(
    ageBand: String,
    onAgeBand: (String) -> Unit,
    movieRatingLimit: String,
    onMovieRating: (String) -> Unit,
    tvRatingLimit: String,
    onTvRating: (String) -> Unit,
    blockedGenreIds: Set<Int>,
    onBlockedGenres: (Set<Int>) -> Unit,
    blockedTitlesText: String,
    onBlockedTitles: (String) -> Unit,
    allowUnrated: Boolean,
    onAllowUnrated: (Boolean) -> Unit,
    kidsSearchEnabled: Boolean,
    onKidsSearch: (Boolean) -> Unit,
    kidsAutoplayEnabled: Boolean,
    onKidsAutoplay: (Boolean) -> Unit
) {
    Text("Kids profile settings", fontWeight = FontWeight.Bold)
    Text("Age group", color = MaterialTheme.colorScheme.onSurfaceVariant)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        listOf("little", "younger", "older", "teens").forEach { band ->
            FilterChip(selected = ageBand == band, onClick = { onAgeBand(band) }, label = { Text(band.replaceFirstChar(Char::uppercase)) })
        }
    }
    ProfileChoiceMenu("Maximum movie rating", movieRatingLimit, listOf("G", "PG", "PG-13", "R", "NC-17"), onMovieRating)
    ProfileChoiceMenu("Maximum TV rating", tvRatingLimit, listOf("TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"), onTvRating)
    Row {
        Checkbox(allowUnrated, onAllowUnrated)
        Text("Allow unrated titles", modifier = Modifier.padding(top = 12.dp))
    }
    Text("Blocked genres", fontWeight = FontWeight.SemiBold)
    KIDS_GENRES.chunked(2).forEach { pair ->
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            pair.forEach { (label, id) ->
                Row(Modifier.weight(1f)) {
                    Checkbox(id in blockedGenreIds, { checked ->
                        onBlockedGenres(if (checked) blockedGenreIds + id else blockedGenreIds - id)
                    })
                    Text(label, modifier = Modifier.padding(top = 12.dp), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
    OutlinedTextField(
        value = blockedTitlesText,
        onValueChange = onBlockedTitles,
        modifier = Modifier.fillMaxWidth(),
        label = { Text("Blocked TMDB title IDs") },
        supportingText = { Text("Enter numeric IDs or movie:ID / tv:ID. A plain ID blocks both formats.") }
    )
    Row {
        Checkbox(kidsSearchEnabled, onKidsSearch)
        Text("Allow title search", modifier = Modifier.padding(top = 12.dp))
    }
    Row {
        Checkbox(kidsAutoplayEnabled, onKidsAutoplay)
        Text("Allow autoplay", modifier = Modifier.padding(top = 12.dp))
    }
}

@Composable
private fun ProfileChoiceMenu(label: String, selected: String, options: List<String>, onSelected: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { expanded = true }) { Text("$label: $selected") }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(option) }, onClick = { onSelected(option); expanded = false })
            }
        }
    }
}

private fun parseBlockedTitleIds(value: String): List<String> = value.split(",", "\\n", " ", ";")
    .map { it.trim().lowercase() }
    .filter { it.isNotEmpty() }
    .flatMap { token ->
        when {
            token.matches(Regex("^[1-9][0-9]{0,11}$")) -> listOf("movie:$token", "tv:$token")
            token.matches(Regex("^(movie|tv):[1-9][0-9]{0,11}$")) -> listOf(token)
            else -> emptyList()
        }
    }
    .distinct()
    .take(100)


private suspend fun compressNativeProfilePhoto(context: Context, uri: Uri): String = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    val mime = resolver.getType(uri)?.lowercase()
    require(mime in setOf("image/jpeg", "image/png", "image/webp", "image/avif")) {
        "Choose a JPEG, PNG, WebP or AVIF photo."
    }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        ?: error("The selected photo could not be opened.")
    require(bounds.outWidth > 0 && bounds.outHeight > 0 &&
        bounds.outWidth.toLong() * bounds.outHeight.toLong() <= 40_000_000L) {
        "Choose a photo with dimensions under 40 megapixels."
    }
    var sample = 1
    while (maxOf(bounds.outWidth / sample, bounds.outHeight / sample) > 512) sample *= 2
    val options = BitmapFactory.Options().apply {
        inSampleSize = sample
        inPreferredConfig = Bitmap.Config.RGB_565
    }
    val bitmap = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        ?: error("The selected photo could not be decoded.")
    try {
        val output = ByteArrayOutputStream()
        var encoded = ByteArray(0)
        for (quality in listOf(82, 74, 66, 58, 50)) {
            output.reset()
            bitmap.compress(Bitmap.CompressFormat.WEBP, quality, output)
            encoded = output.toByteArray()
            if (encoded.size <= 130 * 1024) break
        }
        require(encoded.isNotEmpty() && encoded.size <= 130 * 1024) {
            "That photo is still too large. Choose a simpler image."
        }
        "data:image/webp;base64," + Base64.encodeToString(encoded, Base64.NO_WRAP)
    } finally {
        bitmap.recycle()
    }
}
