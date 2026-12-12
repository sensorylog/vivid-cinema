@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.vividcinema.app.ui

import android.Manifest
import android.content.pm.PackageManager

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.widget.FrameLayout
import android.view.ViewGroup
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import com.vividcinema.app.domain.model.MediaTitle
import com.vividcinema.app.domain.model.VividProfile

private data class NavItem(val route: String, val label: String, val glyph: String)
private val primaryNav = listOf(
    NavItem("home", "Home", "⌂"), NavItem("browse", "Browse", "⌕"),
    NavItem("for-you", "For You", "✦"), NavItem("library", "Library", "▣"),
    NavItem("more", "More", "•••")
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VividApp(vm: VividViewModel = viewModel()) {
    val state by vm.state.collectAsState()
    var page by remember { mutableStateOf("home") }
    BackHandler(enabled = state.selected != null || page != "home") {
        if (page == "watch") page = "detail"
        else if (state.selected != null) { vm.clearSelection(); page = "browse" }
        else page = "home"
    }
    LaunchedEffect(page, state.accountEmail) {
        when (page) {
            "home" -> vm.loadHome()
            "browse" -> vm.loadCategory("Trending")
            "for-you" -> vm.loadForYou()
            "anime" -> vm.loadCategory("Anime")
            "live" -> vm.loadCategory("Trending")
            "news" -> vm.loadNews()
            "account" -> if (state.accountEmail != null) vm.loadProfiles()
        }
    }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            if (page != "watch") {
                TopAppBar(
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("VIVID", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Black)
                            Spacer(Modifier.width(5.dp))
                            Text("CINEMA", fontWeight = FontWeight.Bold)
                        }
                    },
                    actions = {
                        TextButton(onClick = { page = "browse" }) { Text("SEARCH") }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = Color(0xFF090B10))
                )
            }
        },
        bottomBar = {
            if (page != "watch") {
                NavigationBar(containerColor = Color(0xFF10141C)) {
                    primaryNav.forEach { item ->
                        NavigationBarItem(
                            selected = page == item.route,
                            onClick = { vm.clearSelection(); page = item.route },
                            icon = { Text(item.glyph, style = MaterialTheme.typography.titleLarge) },
                            label = { Text(item.label) },
                            alwaysShowLabel = true
                        )
                    }
                }
            }
        }
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when {
                state.selected != null && page == "detail" -> DetailScreen(state.selected!!, state.details, state.recommendations,
                    onBack = { vm.clearSelection(); page = "browse" },
                    onSave = { vm.toggleSaved(state.selected!!) },
                    isSaved = state.saved.any { it.id == state.selected!!.id && it.mediaType == state.selected!!.mediaType },
                    onSelect = { vm.select(it) }, onWatch = { page = "watch" })
                page == "home" -> HomeScreen(state, onSelect = { vm.select(it); page = "detail" }, onBrowse = { page = "browse" })
                page == "browse" -> BrowseScreen(state, onSearch = vm::search, onCategory = vm::loadCategory,
                    onSelect = { vm.select(it); page = "detail" })
                page == "for-you" -> ForYouScreen(state, onSelect = { vm.select(it); page = "detail" }, onRefresh = { vm.loadForYou() })
                page == "library" -> LibraryScreen(state.saved, onSelect = { vm.select(it); page = "detail" })
                page == "more" -> MoreScreen(onNavigate = { page = it }, email = state.accountEmail)
                page == "account" -> AccountScreen(state, onSignIn = vm::signIn, onSignUp = vm::signUp,
                    onGoogleSignIn = vm::signInWithGoogle,
                    onReset = vm::resetPassword, onResendVerification = vm::resendVerification,
                    onSignOut = vm::signOut, onCreateProfile = vm::createProfile, onSelectProfile = vm::selectProfile,
                    onUpdateProfile = vm::updateProfile, onDeleteProfile = vm::deleteProfile,
                    onSetProfilePin = vm::setProfilePin, onRemoveProfilePin = vm::removeProfilePin,
                    onResetProfilePin = vm::resetProfilePin)
                page == "anime" -> CatalogueScreen("Anime", state, onSelect = { vm.select(it); page = "detail" }, onRefresh = { vm.loadCategory("Anime") })
                page == "live" -> LiveScreen()
                page == "news" -> NewsScreen(state)
                page == "watch-rooms" -> WatchRoomsScreen(state, vm, state.accountEmail, onAccount = { page = "account" }, onOpenScreening = { page = "watch-room-player" })
                page == "watch-room-player" -> state.watchRoomLobby?.let { lobby ->
                    WatchRoomSynchronizedPlayerScreen(
                        lobby = lobby,
                        playback = state.watchRoomPlayback,
                        vm = vm,
                        appCheckToken = vm.cachedAppCheckToken()?.first.orEmpty(),
                        onBack = { page = "watch-rooms" }
                    )
                } ?: WatchRoomsScreen(state, vm, state.accountEmail, onAccount = { page = "account" }, onOpenScreening = { page = "watch-room-player" })
                page == "watch" -> WatchScreen(state.selected, onBack = { page = "detail" })
                page == "african-stories" -> AfricanStoriesDevelopmentScreen(onBack = { page = "home" })
                page == "downloads" -> FeatureInfoScreen("Downloads", "The download engine is deliberately postponed until after Phase 3. It will be integrated from the separate repository you provide. No movie or TV download engine is active in this native build.")
                else -> MoreScreen(onNavigate = { page = it }, email = state.accountEmail)
            }
            if (state.loading) CircularProgressIndicator(Modifier.align(Alignment.TopCenter).padding(top = 12.dp), color = MaterialTheme.colorScheme.primary)
            state.error?.let { ErrorBanner(it, Modifier.align(Alignment.BottomCenter)) }
        }
    }
}

@Composable
private fun HomeScreen(state: VividUiState, onSelect: (MediaTitle) -> Unit, onBrowse: () -> Unit) {
    LazyColumn(contentPadding = PaddingValues(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        item {
            Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp)) {
                Text("YOUR NEXT GREAT WATCH", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                Text("Stories worth\nstaying in for.", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
                Spacer(Modifier.height(8.dp))
                Text("Discover films, series and worlds picked for your screen.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(14.dp))
                Button(onClick = onBrowse, shape = RoundedCornerShape(12.dp)) { Text("Explore Vivid") }
            }
        }
        item { MediaShelf("Trending today", state.trending, onSelect) }
        item { MediaShelf("Popular movies", state.movies, onSelect) }
        item { MediaShelf("Series to explore", state.series, onSelect) }
        if (state.error != null) item { Text("Pull down or revisit Home to try loading again.", Modifier.padding(horizontal = 18.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
private fun MediaShelf(title: String, items: List<MediaTitle>, onSelect: (MediaTitle) -> Unit) {
    if (items.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, Modifier.padding(horizontal = 18.dp), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        LazyRow(contentPadding = PaddingValues(horizontal = 18.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(items, key = { it.mediaType + it.id }) { item -> PosterCard(item, onClick = { onSelect(item) }) }
        }
    }
}

@Composable
private fun PosterCard(item: MediaTitle, onClick: () -> Unit) {
    Column(Modifier.width(132.dp).clickable(onClick = onClick)) {
        AsyncImage(model = item.posterUrl, contentDescription = item.title,
            modifier = Modifier.fillMaxWidth().height(190.dp).clip(RoundedCornerShape(14.dp)).background(Color(0xFF202633)))
        Spacer(Modifier.height(7.dp))
        Text(item.title, maxLines = 2, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(item.year + "  ·  ★ " + String.format("%.1f", item.voteAverage),
            style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun BrowseScreen(state: VividUiState, onSearch: (String) -> Unit, onCategory: (String) -> Unit, onSelect: (MediaTitle) -> Unit) {
    var query by remember { mutableStateOf("") }
    val categories = listOf("Trending", "Movies", "TV Series", "Top Rated", "Anime")
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            placeholder = { Text("Search movies, series and people") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSearch(query) }),
            trailingIcon = { TextButton(onClick = { onSearch(query) }, enabled = query.isNotBlank()) { Text("Search") } }
        )
        LazyRow(contentPadding = PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(categories) { category -> AssistChip(onClick = { onCategory(category) }, label = { Text(category) }) }
        }
        if (state.results.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Text(
                    if (query.isBlank()) "Find your next favourite." else if (state.loading) "Searching Vivid…" else "No matches found.",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    if (query.isBlank()) "Search by title or explore a collection." else "Try another title or check the spelling.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else MediaGrid(state.results, onSelect)
    }
}

@Composable
private fun MediaGrid(items: List<MediaTitle>, onSelect: (MediaTitle) -> Unit) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items(items, key = { it.mediaType + it.id }) { item ->
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF141A24)).clickable { onSelect(item) }.padding(10.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                AsyncImage(model = item.posterUrl, contentDescription = item.title,
                    modifier = Modifier.width(76.dp).height(108.dp).clip(RoundedCornerShape(9.dp)).background(Color.DarkGray))
                Column(Modifier.weight(1f)) {
                    Text(item.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text((if (item.mediaType == "tv") "TV Series" else "Movie") + " · " + item.year + " · ★ " + String.format("%.1f", item.voteAverage),
                        color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(5.dp))
                    Text(item.overview.ifBlank { "Explore this title on Vivid Cinema." }, maxLines = 3, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
private fun DetailScreen(item: MediaTitle, details: com.vividcinema.app.domain.model.MediaDetails?, recommendations: List<MediaTitle>, onBack: () -> Unit, onSave: () -> Unit, isSaved: Boolean, onSelect: (MediaTitle) -> Unit, onWatch: () -> Unit) {
    val uriHandler = LocalUriHandler.current
    LazyColumn(contentPadding = PaddingValues(bottom = 30.dp)) {
        item {
            Box {
                AsyncImage(model = item.backdropUrl ?: item.posterUrl, contentDescription = null,
                    modifier = Modifier.fillMaxWidth().height(240.dp).background(Color(0xFF202633)))
                Box(Modifier.fillMaxWidth().height(240.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xFF090B10)))))
                TextButton(onClick = onBack, modifier = Modifier.align(Alignment.TopStart).padding(8.dp)) { Text("← Back") }
            }
            Column(Modifier.padding(horizontal = 18.dp)) {
                Text(item.title, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.ExtraBold)
                Text((if (item.mediaType == "tv") "TV SERIES" else "MOVIE") + "  ·  " + item.year + "  ·  ★ " + String.format("%.1f", item.voteAverage),
                    color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                Spacer(Modifier.height(12.dp))
                Text(item.overview.ifBlank { "No synopsis is available yet." }, color = MaterialTheme.colorScheme.onSurfaceVariant)
                details?.let { info ->
                    if (info.tagline.isNotBlank()) Text("“" + info.tagline + "”", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    if (info.genres.isNotEmpty()) Text(info.genres.joinToString("  ·  "), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                    info.runtimeMinutes?.let { Text(it.toString() + " min", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall) }
                    if (info.cast.isNotEmpty()) Text("Starring  ·  " + info.cast.joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    if (info.streamingProviders.isNotEmpty()) Text("Available on  ·  " + info.streamingProviders.joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    info.trailerUrl?.let { url -> TextButton(onClick = { runCatching { uriHandler.openUri(url) } }) { Text("Watch trailer ↗") } }
                }
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(onClick = onWatch, modifier = Modifier.weight(1f)) { Text("▶  Watch") }
                    OutlinedButton(onClick = onSave) { Text(if (isSaved) "✓ Saved" else "+ My List") }
                }
            }
        }
        if (recommendations.isNotEmpty()) item { Spacer(Modifier.height(22.dp)); MediaShelf("More like this", recommendations, onSelect) }
    }
}

@Composable
private fun ForYouScreen(state: VividUiState, onSelect: (MediaTitle) -> Unit, onRefresh: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(18.dp)) {
            Text("MADE FOR YOUR NEXT MOVIE NIGHT", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
            Text("For You", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
            Text("A discovery mix from Vivid's current trending catalogue. Personal taste signals and account sync are being expanded.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            TextButton(onClick = onRefresh) { Text("Refresh picks ↻") }
        }
        MediaGrid(state.results, onSelect)
    }
}

@Composable
private fun LibraryScreen(saved: List<MediaTitle>, onSelect: (MediaTitle) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Text("My Library", Modifier.padding(start = 18.dp, top = 18.dp, bottom = 8.dp), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        if (saved.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Your list starts here.", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("Save a movie or series to keep it close.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        } else MediaGrid(saved, onSelect)
    }
}

@Composable
private fun CatalogueScreen(title: String, state: VividUiState, onSelect: (MediaTitle) -> Unit, onRefresh: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(18.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
            TextButton(onClick = onRefresh) { Text("Refresh") }
        }
        MediaGrid(state.results, onSelect)
    }
}

@Composable
private fun MoreScreen(onNavigate: (String) -> Unit, email: String?) {
    LazyColumn(contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Text("More from Vivid", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
            Text(email ?: "Sign in to sync your Vivid account", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(12.dp))
        }
        items(listOf(
            "account" to "Account & profiles", "anime" to "Anime", "live" to "Vivid Live",
            "news" to "Cinema News", "watch-rooms" to "Watch Rooms", "african-stories" to "African Stories", "downloads" to "Downloads · after Phase 3"
        )) { entry ->
            Surface(onClick = { onNavigate(entry.first) }, color = Color(0xFF151B25), shape = RoundedCornerShape(14.dp)) {
                Row(Modifier.fillMaxWidth().padding(18.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(entry.second, fontWeight = FontWeight.SemiBold)
                    Text("→", color = MaterialTheme.colorScheme.primary)
                }
            }
        }
    }
}

@Composable
private fun AccountScreen(
    state: VividUiState,
    onSignIn: (String, String) -> Unit,
    onSignUp: (String, String) -> Unit,
    onGoogleSignIn: (android.content.Context) -> Unit,
    onReset: (String) -> Unit,
    onResendVerification: (String, String) -> Unit,
    onSignOut: () -> Unit,
    onCreateProfile: (String) -> Unit,
    onSelectProfile: (String, String?) -> Unit,
    onUpdateProfile: (String, String, String) -> Unit,
    onDeleteProfile: (String) -> Unit,
    onSetProfilePin: (String, String, String) -> Unit,
    onRemoveProfilePin: (String, String) -> Unit,
    onResetProfilePin: (String) -> Unit
) {
    val context = LocalContext.current
    var newProfile by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var register by remember { mutableStateOf(false) }
    var pinTarget by remember { mutableStateOf<VividProfile?>(null) }
    var profilePin by remember { mutableStateOf("") }
    var editTarget by remember { mutableStateOf<VividProfile?>(null) }
    var editName by remember { mutableStateOf("") }
    var editAvatar by remember { mutableStateOf("aurora") }
    var avatarMenuExpanded by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<VividProfile?>(null) }
    var managePinTarget by remember { mutableStateOf<VividProfile?>(null) }
    var managePinMode by remember { mutableStateOf("set") }
    var newProfilePin by remember { mutableStateOf("") }
    var currentProfilePin by remember { mutableStateOf("") }
    val avatarIds = listOf("aurora", "ember", "nebula", "eclipse", "nova", "prism", "orbit", "titan", "ripple", "halo", "flux", "onyx", "solstice", "comet", "vortex", "lumen")
    val canManageProfiles = state.activeProfileId != "default" && state.profiles.any { it.id == state.activeProfileId && !it.isKids }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(22.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Your Vivid account", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        if (state.accountEmail != null) {
            Text("Signed in as", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(state.accountEmail, style = MaterialTheme.typography.titleLarge)
            Text("Your account is connected. Manage your household profiles and their security here.")
            Text("Profiles", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text("Choose the active profile. Each profile keeps its own saved library on this device.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            state.profiles.forEach { profile ->
                val active = profile.id == state.activeProfileId
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Surface(
                        onClick = {
                            if (!active) {
                                when {
                                    profile.isKids -> onSelectProfile(profile.id, null)
                                    profile.hasPin -> { pinTarget = profile; profilePin = "" }
                                    else -> onSelectProfile(profile.id, null)
                                }
                            }
                        },
                        color = if (active) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f) else Color(0xFF151B25),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Row(Modifier.fillMaxWidth().padding(14.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column {
                                Text(profile.name, fontWeight = FontWeight.SemiBold)
                                Text(
                                    when {
                                        profile.isKids -> "Kids Mode is currently paused"
                                        profile.hasPin -> "PIN protected · enter PIN to switch"
                                        else -> "Standard profile"
                                    },
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                            Text(
                                when {
                                    active -> "ACTIVE"
                                    profile.isKids -> "UNAVAILABLE"
                                    profile.hasPin -> "PIN REQUIRED"
                                    else -> "SWITCH"
                                },
                                color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(
                            enabled = canManageProfiles && !profile.isKids && !state.busy,
                            onClick = {
                                editTarget = profile
                                editName = profile.name
                                editAvatar = profile.avatarId
                            }
                        ) { Text("Edit") }
                        TextButton(
                            enabled = canManageProfiles && !profile.isKids && !state.busy && (profile.id != "owner" || state.activeProfileId == "owner"),
                            onClick = {
                                managePinTarget = profile
                                managePinMode = if (profile.hasPin) "change" else "set"
                                newProfilePin = ""
                                currentProfilePin = ""
                            }
                        ) { Text(if (profile.hasPin) "Change PIN" else "Set PIN") }
                        if (profile.hasPin) {
                            TextButton(
                                enabled = canManageProfiles && !profile.isKids && !state.busy && (profile.id != "owner" || state.activeProfileId == "owner"),
                                onClick = {
                                    managePinTarget = profile
                                    managePinMode = "remove"
                                    newProfilePin = ""
                                    currentProfilePin = ""
                                }
                            ) { Text("Remove PIN") }
                        }
                        if (profile.id != "owner") {
                            TextButton(
                                enabled = canManageProfiles && !profile.isKids && !active && !state.busy,
                                onClick = { deleteTarget = profile }
                            ) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
            if (!canManageProfiles) {
                Text("Open an adult viewing profile before editing profiles or changing their security.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            }
            OutlinedTextField(newProfile, { newProfile = it }, modifier = Modifier.fillMaxWidth(), label = { Text("New profile name") }, singleLine = true)
            OutlinedButton(onClick = { onCreateProfile(newProfile); newProfile = "" }, enabled = newProfile.trim().isNotEmpty() && !state.busy) { Text("Add profile") }
            Button(onClick = onSignOut) { Text("Sign out") }
        } else {
            Text("Sign in to keep your Vivid experience connected.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedButton(
                onClick = { onGoogleSignIn(context) },
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth()
            ) { Text(if (state.busy) "Please wait…" else "Continue with Google") }
            Text("or continue with email", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            OutlinedTextField(email, { email = it }, modifier = Modifier.fillMaxWidth(), label = { Text("Email address") }, singleLine = true)
            OutlinedTextField(password, { password = it }, modifier = Modifier.fillMaxWidth(), label = { Text("Password") }, visualTransformation = PasswordVisualTransformation(), singleLine = true)
            Button(onClick = { if (register) onSignUp(email, password) else onSignIn(email, password) }, enabled = !state.busy && email.contains("@") && password.length >= 6, modifier = Modifier.fillMaxWidth()) {
                Text(if (state.busy) "Please wait…" else if (register) "Create account" else "Sign in")
            }
            TextButton(onClick = { register = !register }) { Text(if (register) "Already have an account? Sign in" else "New to Vivid? Create an account") }
            TextButton(onClick = { onReset(email) }, enabled = email.contains("@")) { Text("Forgot password?") }
            TextButton(
                onClick = { onResendVerification(email, password) },
                enabled = !state.busy && email.contains("@") && password.length >= 6
            ) { Text("Resend verification email") }
        }
        state.message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }

    pinTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { pinTarget = null; profilePin = "" },
            title = { Text("Unlock " + target.name) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Enter the four-digit profile PIN. Vivid verifies it securely without sending the PIN itself.")
                    OutlinedTextField(
                        value = profilePin,
                        onValueChange = { profilePin = it.filter(Char::isDigit).take(4) },
                        label = { Text("Profile PIN") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = profilePin.length == 4 && !state.busy,
                    onClick = {
                        onSelectProfile(target.id, profilePin)
                        pinTarget = null
                        profilePin = ""
                    }
                ) { Text(if (state.busy) "Checking…" else "Unlock profile") }
            },
            dismissButton = {
                Row {
                    if (target.hasPin) {
                        TextButton(onClick = {
                            onResetProfilePin(target.id)
                            pinTarget = null
                            profilePin = ""
                        }) { Text("Forgot PIN?") }
                    }
                    TextButton(onClick = { pinTarget = null; profilePin = "" }) { Text("Cancel") }
                }
            }
        )
    }

    editTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { editTarget = null; avatarMenuExpanded = false },
            title = { Text("Edit " + target.name) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = editName,
                        onValueChange = { editName = it.take(48) },
                        label = { Text("Profile name") },
                        singleLine = true
                    )
                    Box {
                        OutlinedButton(onClick = { avatarMenuExpanded = true }) { Text("Avatar · " + editAvatar.uppercase()) }
                        DropdownMenu(expanded = avatarMenuExpanded, onDismissRequest = { avatarMenuExpanded = false }) {
                            avatarIds.forEach { avatar ->
                                DropdownMenuItem(
                                    text = { Text(avatar.replaceFirstChar { it.uppercase() }) },
                                    onClick = { editAvatar = avatar; avatarMenuExpanded = false }
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = editName.trim().isNotEmpty() && !state.busy,
                    onClick = {
                        onUpdateProfile(target.id, editName.trim(), editAvatar)
                        editTarget = null
                    }
                ) { Text(if (state.busy) "Saving…" else "Save changes") }
            },
            dismissButton = { TextButton(onClick = { editTarget = null }) { Text("Cancel") } }
        )
    }

    deleteTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("Delete " + target.name + "?") },
            text = { Text("This permanently removes this profile and its profile-specific saved data. The Main Profile cannot be deleted.") },
            confirmButton = {
                TextButton(
                    enabled = !state.busy,
                    onClick = { onDeleteProfile(target.id); deleteTarget = null }
                ) { Text("Delete profile", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("Cancel") } }
        )
    }

    managePinTarget?.let { target ->
        AlertDialog(
            onDismissRequest = {
                managePinTarget = null
                newProfilePin = ""
                currentProfilePin = ""
            },
            title = { Text(when (managePinMode) {
                "remove" -> "Remove " + target.name + " PIN"
                "change" -> "Change " + target.name + " PIN"
                else -> "Set " + target.name + " PIN"
            }) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (target.hasPin) {
                        OutlinedTextField(
                            value = currentProfilePin,
                            onValueChange = { currentProfilePin = it.filter(Char::isDigit).take(4) },
                            label = { Text("Current four-digit PIN") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true
                        )
                    }
                    if (managePinMode != "remove") {
                        OutlinedTextField(
                            value = newProfilePin,
                            onValueChange = { newProfilePin = it.filter(Char::isDigit).take(4) },
                            label = { Text("New four-digit PIN") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !state.busy && if (managePinMode == "remove") currentProfilePin.length == 4 else newProfilePin.length == 4 && (!target.hasPin || currentProfilePin.length == 4),
                    onClick = {
                        if (managePinMode == "remove") onRemoveProfilePin(target.id, currentProfilePin)
                        else onSetProfilePin(target.id, newProfilePin, currentProfilePin)
                        managePinTarget = null
                        newProfilePin = ""
                        currentProfilePin = ""
                    }
                ) { Text(if (state.busy) "Saving…" else if (managePinMode == "remove") "Remove PIN" else "Save PIN") }
            },
            dismissButton = {
                TextButton(onClick = { managePinTarget = null; newProfilePin = ""; currentProfilePin = "" }) { Text("Cancel") }
            }
        )
    }
}
@Composable
private fun LiveScreen() {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("VIVID LIVE", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
        Text("Live television.\nMade for Vivid.", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        Text(
            "Explore public live-stream listings and play compatible channels inside Vivid. Availability varies by region, provider and stream permissions.",
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Text("CHANNEL GUIDE", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
        Text("What's on live", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Surface(color = Color(0xFF151B25), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("No channels are listed yet.", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    "The website's live-channel feed is currently empty. Verified channels will appear here when that feed is populated. Vivid won't invent channel listings or stream links.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
        Text("Vivid-native guide", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text("Channels will play inside Vivid when a compatible, authorized stream is available.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text("Multiple live sources", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text("Public listings may include more than one provider. Playback availability can vary by region and source.", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun NewsScreen(state: VividUiState) {
    val uriHandler = LocalUriHandler.current
    Column(Modifier.fillMaxSize()) {
        Text("Cinema News", Modifier.padding(start = 18.dp, top = 18.dp, bottom = 4.dp), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        Text("Stories from film, television and entertainment culture.", Modifier.padding(horizontal = 18.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (state.news.isEmpty() && !state.loading) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("The newsroom feed is temporarily unavailable.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(state.news, key = { it.id }) { story ->
                Surface(onClick = { runCatching { uriHandler.openUri(story.sourceUrl) } }, color = Color(0xFF151B25), shape = RoundedCornerShape(14.dp)) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        story.imageUrl?.let { AsyncImage(model = it, contentDescription = null, modifier = Modifier.fillMaxWidth().height(150.dp).clip(RoundedCornerShape(10.dp))) }
                        Text(story.category.uppercase() + "  ·  " + story.publisher, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                        Text(story.headline, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(story.summary, maxLines = 4, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        Text("Read story  →", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
        }
    }
}

@Composable
private fun WatchRoomsScreen(
    state: VividUiState,
    vm: VividViewModel,
    email: String?,
    onAccount: () -> Unit,
    onOpenScreening: () -> Unit
) {
    var appCheckToken by remember(email) { mutableStateOf(vm.cachedAppCheckToken()?.first.orEmpty()) }
    var appCheckExpiry by remember(email) { mutableStateOf(vm.cachedAppCheckToken()?.second ?: 0L) }
    var verificationStarted by remember(email) { mutableStateOf(false) }
    var verificationError by remember(email) { mutableStateOf<String?>(null) }
    var roomName by remember { mutableStateOf("") }
    var filmTitle by remember { mutableStateOf("") }
    var inviteCode by remember { mutableStateOf("") }
    var chatMessage by remember { mutableStateOf("") }
    var queueSearchQuery by remember { mutableStateOf("") }
    val context = LocalContext.current
    val microphonePermission = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) vm.joinWatchRoomVoice(appCheckToken)
        else vm.setWatchRoomVoiceStatus("Microphone permission is required to join the voice call.")
    }

    LaunchedEffect(appCheckToken, appCheckExpiry) {
        if (appCheckToken.isNotBlank() && appCheckExpiry > System.currentTimeMillis()) {
            if (state.watchRoomLobby == null) vm.loadWatchRooms(appCheckToken)
            else vm.refreshWatchRoom(appCheckToken)
        }
    }
    LaunchedEffect(appCheckToken, appCheckExpiry, state.watchRoomLobby?.roomId) {
        val roomId = state.watchRoomLobby?.roomId
        if (roomId != null && appCheckToken.isNotBlank()) {
            while (System.currentTimeMillis() < appCheckExpiry) {
                delay(30_000)
                if (System.currentTimeMillis() >= appCheckExpiry) {
                    vm.clearCachedAppCheckToken()
                    appCheckToken = ""
                    appCheckExpiry = 0L
                    break
                }
                vm.refreshWatchRoom(appCheckToken)
            }
        }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Watch Rooms", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        Text("Create a private room, share an invitation code and chat with members.")
        if (email == null) {
            Text("Sign in to your Vivid account to use Watch Rooms.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Button(onClick = onAccount) { Text("Sign in to Vivid") }
        } else if (appCheckToken.isBlank() || appCheckExpiry <= System.currentTimeMillis()) {
            Text("Vivid uses Cloudflare Turnstile to obtain a short-lived Firebase App Check token before connecting to the Watch Rooms service.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (verificationStarted) {
                TurnstileAppCheckView(
                    onToken = { token, expiry ->
                        vm.cacheAppCheckToken(token, expiry)
                        appCheckToken = token
                        appCheckExpiry = expiry
                        verificationStarted = false
                        verificationError = null
                    },
                    onError = { message ->
                        verificationError = message
                        verificationStarted = false
                    }
                )
            } else {
                Button(onClick = { verificationStarted = true; verificationError = null }) { Text("Connect securely") }
            }
            verificationError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        } else if (state.watchRoomLobby == null) {
            TextButton(onClick = { vm.clearCachedAppCheckToken(); appCheckToken = ""; appCheckExpiry = 0L; verificationError = null }) { Text("Renew secure connection") }
            Text("Create a private screening", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            OutlinedTextField(roomName, { roomName = it.take(48) }, modifier = Modifier.fillMaxWidth(), label = { Text("Room name") }, singleLine = true)
            OutlinedTextField(filmTitle, { filmTitle = it.take(100) }, modifier = Modifier.fillMaxWidth(), label = { Text("Film or series (optional)") }, singleLine = true)
            Button(
                onClick = { vm.createWatchRoom(roomName, filmTitle, appCheckToken); roomName = ""; filmTitle = "" },
                enabled = roomName.isNotBlank() && !state.watchRoomBusy,
                modifier = Modifier.fillMaxWidth()
            ) { Text("Create Watch Room") }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Text("Join with an invitation", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            OutlinedTextField(inviteCode, { inviteCode = it.uppercase().filter { ch -> ch.isLetterOrDigit() }.take(10) },
                modifier = Modifier.fillMaxWidth(), label = { Text("10-character invite code") }, singleLine = true)
            OutlinedButton(
                onClick = { vm.joinWatchRoom(inviteCode, appCheckToken); inviteCode = "" },
                enabled = inviteCode.length == 10 && !state.watchRoomBusy,
                modifier = Modifier.fillMaxWidth()
            ) { Text("Join room") }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Your rooms", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                TextButton(onClick = { vm.loadWatchRooms(appCheckToken) }, enabled = !state.watchRoomBusy) { Text("Refresh") }
            }
            if (state.watchRooms.isEmpty()) {
                Text("No active rooms yet. Create one or join with an invitation.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            state.watchRooms.forEach { room ->
                Surface(
                    onClick = { vm.openWatchRoom(room.roomId, appCheckToken) },
                    color = Color(0xFF151B25),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(room.name, fontWeight = FontWeight.Bold)
                        if (room.filmTitle.isNotBlank()) Text(room.filmTitle, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(room.role.uppercase() + "  ·  " + room.memberCount + " members  ·  " + room.status,
                            color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        } else {
            val lobby = state.watchRoomLobby
            TextButton(onClick = { vm.clearCachedAppCheckToken(); appCheckToken = ""; appCheckExpiry = 0L; verificationError = null }) { Text("Renew secure connection") }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { vm.closeWatchRoomView(); vm.loadWatchRooms(appCheckToken) }) { Text("← All rooms") }
                TextButton(onClick = { vm.refreshWatchRoom(appCheckToken) }, enabled = !state.watchRoomBusy) { Text("Refresh") }
            }
            Text(lobby.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold)
            Text(lobby.status.uppercase() + "  ·  " + lobby.members.size + " members", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { vm.createWatchRoomInvite(appCheckToken) }, enabled = !state.watchRoomBusy) { Text("Create invite") }
                OutlinedButton(onClick = { vm.leaveWatchRoom(appCheckToken) }, enabled = !state.watchRoomBusy) { Text("Leave room") }
            }
            state.watchRoomInviteCode?.let { code ->
                Surface(color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f), shape = RoundedCornerShape(10.dp)) {
                    Text("Invite code:  $code", Modifier.padding(12.dp), color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Text("Room voice", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text(
                state.watchRoomVoiceStatus ?: "Join the optional voice call. Voice audio is separate from movie playback.",
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            if (state.watchRoomVoiceConnected) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { vm.setWatchRoomVoiceMuted(!state.watchRoomVoiceMuted) }) {
                        Text(if (state.watchRoomVoiceMuted) "Unmute microphone" else "Mute microphone")
                    }
                    OutlinedButton(onClick = vm::leaveWatchRoomVoice) { Text("Leave voice") }
                }
            } else {
                Button(
                    onClick = {
                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                            vm.joinWatchRoomVoice(appCheckToken)
                        } else {
                            microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    },
                    enabled = !state.watchRoomBusy
                ) { Text("Join voice call") }
            }
            Text("People here", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            lobby.members.forEach { member ->
                Text((if (member.isOnline) "● " else "○ ") + member.displayName + " · " + member.role,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Text("Screening queue", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            OutlinedTextField(
                queueSearchQuery,
                { queueSearchQuery = it.take(80) },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Find a film or series to add") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { vm.searchWatchRoomTitles(queueSearchQuery) })
            )
            OutlinedButton(
                onClick = { vm.searchWatchRoomTitles(queueSearchQuery) },
                enabled = queueSearchQuery.isNotBlank() && !state.watchRoomBusy
            ) { Text("Search titles") }
            state.watchRoomSearchResults.forEach { result ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(result.title, fontWeight = FontWeight.SemiBold)
                        Text((if (result.mediaType == "tv") "TV series" else "Movie") + " · " + result.year,
                            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                    }
                    TextButton(onClick = { vm.addWatchRoomQueueItem(result, appCheckToken) }, enabled = !state.watchRoomBusy) { Text("Add") }
                }
            }
            if (lobby.queue.isEmpty()) Text("The queue is empty.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            lobby.queue.forEachIndexed { index, item ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text((index + 1).toString() + ". " + item.title, fontWeight = FontWeight.SemiBold)
                        Text(item.voteCount.toString() + " votes · " + item.status, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                    }
                    if (state.watchRoomPlayback?.role == "host" && item.status == "queued") {
                        TextButton(onClick = { vm.startWatchRoomScreening(item.id, appCheckToken) }, enabled = !state.watchRoomBusy) { Text("Start") }
                    }
                }
            }
            lobby.activeScreening?.let { screening ->
                Surface(color = MaterialTheme.colorScheme.primary.copy(alpha = 0.10f), shape = RoundedCornerShape(12.dp)) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("ACTIVE SCREENING", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                        Text(screening.title, fontWeight = FontWeight.Bold)
                        Text("Player 1 · BingeAPI. Guests follow the host's shared playback clock.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        Button(onClick = onOpenScreening) { Text("Open synchronized screening") }
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Text("Room chat", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            if (lobby.chat.isEmpty()) Text("Start the conversation.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            lobby.chat.takeLast(40).forEach { message ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(message.displayName, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                    Text(message.text)
                }
            }
            OutlinedTextField(chatMessage, { chatMessage = it.take(500) }, modifier = Modifier.fillMaxWidth(), label = { Text("Write a message") }, singleLine = true)
            Button(
                onClick = { vm.sendWatchRoomMessage(chatMessage, appCheckToken); chatMessage = "" },
                enabled = chatMessage.isNotBlank() && !state.watchRoomBusy,
                modifier = Modifier.fillMaxWidth()
            ) { Text("Send message") }
        }
        if (state.watchRoomBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
        state.watchRoomMessage?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
        state.watchRoomError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

@Composable
private fun WatchScreen(item: MediaTitle?, onBack: () -> Unit) {
    val context = LocalContext.current
    var source by remember(item?.id) { mutableStateOf("bingeapi") }
    var playerTwo by remember(item?.id) { mutableStateOf(false) }
    var playerTwoServer by remember(item?.id) { mutableStateOf("moviesapi") }
    var season by remember(item?.id) { mutableStateOf("1") }
    var episode by remember(item?.id) { mutableStateOf("1") }
    var isFullscreen by remember { mutableStateOf(false) }
    var customView by remember { mutableStateOf<android.view.View?>(null) }
    var customViewCallback by remember { mutableStateOf<WebChromeClient.CustomViewCallback?>(null) }
    var exitFullscreen by remember { mutableStateOf<(() -> Unit)?>(null) }

    val numericId = item?.id?.takeIf { it > 0 }?.toString().orEmpty()
    val type = item?.mediaType ?: "movie"
    val isAnime = item?.let { it.genreIds.contains(16) && it.originalLanguage == "ja" } == true
    val safeSeason = season.toIntOrNull()?.coerceIn(1, 100) ?: 1
    val safeEpisode = episode.toIntOrNull()?.coerceIn(1, 10000) ?: 1
    val playerUrl = com.vividcinema.app.core.playback.PlaybackUrlBuilder.build(
        tmdbId = item?.id,
        mediaType = type,
        season = safeSeason,
        episode = safeEpisode,
        isAnime = isAnime,
        playerTwo = playerTwo,
        playerOneSource = source,
        playerTwoServer = playerTwoServer
    ).orEmpty()

    val container = remember(context) { FrameLayout(context) }
    val webView = remember(context) { WebView(context) }
    DisposableEffect(webView, container) {
        val params = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        if (webView.parent == null) container.addView(webView, params)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.settings.javaScriptCanOpenWindowsAutomatically = false
        webView.settings.setSupportMultipleWindows(false)

        val chrome = object : WebChromeClient() {
            override fun onShowCustomView(view: android.view.View, callback: CustomViewCallback) {
                if (customView != null) {
                    callback.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                container.removeView(webView)
                container.addView(view, params)
                isFullscreen = true
            }

            override fun onHideCustomView() {
                val activeView = customView ?: return
                container.removeView(activeView)
                customView = null
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
                if (webView.parent == null) container.addView(webView, params)
                isFullscreen = false
            }
        }
        webView.webChromeClient = chrome
        exitFullscreen = { chrome.onHideCustomView() }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return request.url.scheme != "https"
            }
        }
        onDispose {
            customView?.let { container.removeView(it) }
            customView = null
            customViewCallback?.onCustomViewHidden()
            customViewCallback = null
            exitFullscreen = null
            webView.stopLoading()
            webView.destroy()
            container.removeAllViews()
        }
    }
    BackHandler(enabled = isFullscreen) { exitFullscreen?.invoke() }

    Column(
        Modifier.fillMaxSize().padding(if (isFullscreen) 0.dp else 14.dp),
        verticalArrangement = Arrangement.spacedBy(if (isFullscreen) 0.dp else 10.dp)
    ) {
        if (!isFullscreen) {
            TextButton(onClick = onBack) { Text("← Title details") }
            Text(item?.title ?: "Vivid Player", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold)
            if (type == "tv") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(season, { season = it.filter(Char::isDigit).take(3) }, modifier = Modifier.weight(1f), label = { Text("Season") }, singleLine = true)
                    OutlinedTextField(episode, { episode = it.filter(Char::isDigit).take(5) }, modifier = Modifier.weight(1f), label = { Text("Episode") }, singleLine = true)
                }
            }
            if (isAnime) {
                Text("ANIME PLAYER  ·  VIDAPI", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = !playerTwo, onClick = { playerTwo = false }, label = { Text("PLAYER 1") })
                    FilterChip(selected = playerTwo, onClick = { playerTwo = true }, label = { Text("PLAYER 2") })
                }
            }
            if (isAnime) {
                Text("Anime playback stays on Vivid's dedicated anime provider route.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            } else if (!playerTwo) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = source == "bingeapi", onClick = { source = "bingeapi" }, label = { Text("BingeAPI · Primary") })
                    FilterChip(selected = source == "embedwave", onClick = { source = "embedwave" }, label = { Text("EmbedWave · Alternate") })
                }
            } else {
                val servers = com.vividcinema.app.core.playback.PlaybackUrlBuilder.playerTwoServers(item?.id)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(servers) { server ->
                        FilterChip(selected = playerTwoServer == server.first, onClick = { playerTwoServer = server.first }, label = { Text(server.second) })
                    }
                }
            }
        }
        AndroidView(
            factory = { container },
            update = { root ->
                if (!isFullscreen && webView.parent == null) {
                    root.addView(webView, FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    ))
                }
                if (!isFullscreen && webView.url != playerUrl && numericId.isNotBlank()) webView.loadUrl(playerUrl)
            },
            modifier = Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(if (isFullscreen) 0.dp else 14.dp)).background(Color.Black)
        )
        if (!isFullscreen) {
            Text(
                "Vivid's native screens host the selected provider inside a dedicated player surface. Full-screen playback is handled by Android WebView; provider stream quality and availability remain provider-managed.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall
            )
        }
    }
}

@Composable
private fun AfricanStoriesDevelopmentScreen(onBack: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Surface(color = MaterialTheme.colorScheme.primary.copy(alpha = 0.14f), shape = RoundedCornerShape(50)) {
            Text(
                "IN DEVELOPMENT",
                Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold
            )
        }
        Text("VIVID CINEMA ORIGINAL", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
        Text("African Stories.", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        Text(
            "A new home for African cinema, documentaries, filmmakers and the stories behind the screen.",
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant, modifier = Modifier.padding(vertical = 4.dp))
        Text(
            "We're building this experience with careful research, editorial review and rights-cleared viewing pathways. The full destination isn't open yet.",
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        OutlinedButton(onClick = onBack) { Text("←  Back to Vivid Cinema") }
        Spacer(Modifier.height(8.dp))
        Text("A more complete African screen library is on its way.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun FeatureInfoScreen(title: String, description: String) {
    Column(Modifier.fillMaxSize().padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.ExtraBold)
        Text(description, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ErrorBanner(message: String, modifier: Modifier = Modifier) {
    Surface(modifier.padding(12.dp), color = Color(0xFF49252B), shape = RoundedCornerShape(12.dp)) {
        Text(message, Modifier.padding(14.dp), color = Color.White, style = MaterialTheme.typography.bodySmall)
    }
}
