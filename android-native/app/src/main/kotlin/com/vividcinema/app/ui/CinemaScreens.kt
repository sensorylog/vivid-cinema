package com.vividcinema.app.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalContext
import coil.compose.AsyncImage
import com.vividcinema.app.data.catalog.CinemaTitle
import com.vividcinema.app.data.catalog.CinemaEpisode
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.download.OfflineReleaseOption
import com.vividcinema.app.data.download.offlineSeasonContentId
import com.vividcinema.app.data.download.offlineEpisodeContentId
import com.vividcinema.app.data.catalog.NativeCatalogRepository
import com.vividcinema.app.data.library.LibraryEntry
import com.vividcinema.app.data.library.NativeLibraryRepository
import com.vividcinema.app.data.premium.NativeMembership
import com.vividcinema.app.data.premium.NativePremiumRepository
import com.vividcinema.app.data.profile.NativeProfile
import com.vividcinema.app.data.profile.NativeProfileRepository
import kotlinx.coroutines.launch
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

data class GuestResumeState(val title: CinemaTitle?, val tab: String, val query: String)

private data class PendingOfflineReleaseSelection(
    val title: CinemaTitle,
    val contentId: String,
    val displayTitle: String,
    val options: List<OfflineReleaseOption>
)

private enum class CinemaTab(val label: String) { HOME("Home"), BROWSE("Browse"), FOR_YOU("For You"), LIBRARY("Library"), NEWS("News"), SEARCH("Search"), DOWNLOADS("Downloads"), PREMIUM("Premium"), PROFILE("Profile") }

@Composable
fun NativeCinemaScreen(profile: NativeProfile, catalog: NativeCatalogRepository, library: NativeLibraryRepository,
    premium: NativePremiumRepository, downloads: NativeDownloadRepository, profileRepository: NativeProfileRepository,
    initialResume: GuestResumeState? = null,
    onSwitchProfile: () -> Unit, onSignOut: () -> Unit, onProfileChanged: () -> Unit) {
    var tab by remember(initialResume?.tab) { mutableStateOf(when (initialResume?.tab) { "Browse", "Discover" -> CinemaTab.BROWSE; "For You" -> CinemaTab.FOR_YOU; "News" -> CinemaTab.NEWS; "Search" -> CinemaTab.SEARCH; "Library", "My Vivid" -> CinemaTab.LIBRARY; "Downloads" -> CinemaTab.DOWNLOADS; "Anime", "Premium" -> CinemaTab.PREMIUM; "Profile" -> CinemaTab.PROFILE; else -> CinemaTab.HOME }) }
    var refresh by remember { mutableStateOf(0) }
    var selectedTitle by remember(initialResume?.title) { mutableStateOf<CinemaTitle?>(initialResume?.title) }
    var playingTitle by remember { mutableStateOf<CinemaTitle?>(null) }
    var playbackSeason by remember { mutableStateOf(1) }
    var playbackEpisode by remember { mutableStateOf(1) }
    var premiumGateMessage by remember { mutableStateOf<String?>(null) }
    var selectedOffline by remember { mutableStateOf<Triple<String, String, String>?>(null) }
    var downloadNotice by remember { mutableStateOf<String?>(null) }
    var downloadBusy by remember { mutableStateOf(false) }
    var releaseSelection by remember { mutableStateOf<PendingOfflineReleaseSelection?>(null) }
    val downloadScope = rememberCoroutineScope()
    val startDownload: (String, String, String) -> Unit = { contentId, displayTitle, releaseId ->
        downloadScope.launch {
            downloadBusy = true
            downloadNotice = "Preparing your offline download…"
            try {
                if (releaseId.startsWith("discovered:")) {
                    // User-selected local search results go directly to the
                    // device-local torrent manager; no server grant or Vivid
                    // sign-in is part of this flow.
                    downloads.enqueueDiscoveredTorrent(contentId, profile.id, releaseId, displayTitle)
                } else {
                    val grant = downloads.authorizeOffline(contentId, profile.id, releaseId)
                    when (grant.sourceType) {
                        "magnet" -> downloads.enqueueAuthorizedTorrent(grant, displayTitle)
                        "https" -> downloads.enqueueAuthorizedFile(grant, displayTitle)
                        "hls", "dash" -> downloads.enqueueAuthorizedAdaptive(grant, displayTitle)
                        else -> error("This download format is not supported.")
                    }
                }
                downloadNotice = "$displayTitle added to My Downloads."
            } catch (error: Exception) {
                downloadNotice = error.message ?: "Offline download is unavailable for this title."
            } finally { downloadBusy = false }
        }
    }
    val requestDownloadFor: (CinemaTitle, String, String) -> Unit = { title, contentId, displayTitle ->
        downloadScope.launch {
            downloadBusy = true
            downloadNotice = "Checking available download qualities…"
            try {
                val searchResult = downloads.availableOfflineReleases(contentId, profile.id, displayTitle, title.isAnime)
                val options = searchResult.releases
                require(options.isNotEmpty()) { searchResult.message ?: "No matching releases were found for this title." }
                if (options.size == 1) startDownload(contentId, displayTitle, options.first().id)
                else {
                    releaseSelection = PendingOfflineReleaseSelection(title, contentId, displayTitle, options)
                    downloadNotice = null
                }
            } catch (error: Exception) {
                downloadNotice = error.message ?: "No matching releases were found for this title."
            } finally { downloadBusy = false }
        }
    }
    val requestDownload: (CinemaTitle) -> Unit = { title ->
        requestDownloadFor(title, title.mediaType + ":" + title.id, title.title)
    }
    val requestSeasonDownload: (Int) -> Unit = { season ->
        selectedTitle?.let { title ->
            requestDownloadFor(title, offlineSeasonContentId(title.id, season), title.title + " · Season " + season)
        }
    }
    val requestEpisodeDownload: (Int, Int, String) -> Unit = { season, episode, episodeTitle ->
        selectedTitle?.let { title ->
            val contentId = offlineEpisodeContentId(title.id, season, episode)
            val displayTitle = title.title + " · S" + season.toString().padStart(2, '0') +
                " E" + episode.toString().padStart(2, '0') + " · " + episodeTitle
            requestDownloadFor(title, contentId, displayTitle)
        }
    }
    releaseSelection?.let { selection ->
        AlertDialog(
            onDismissRequest = { releaseSelection = null },
            title = { Text("Choose download quality") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(selection.displayTitle, style = MaterialTheme.typography.titleSmall)
                    selection.options.forEach { option ->
                        TextButton(onClick = {
                            releaseSelection = null
                            startDownload(selection.contentId, selection.displayTitle, option.id)
                        }, modifier = Modifier.fillMaxWidth()) {
                            val size = if (option.sizeBytes > 0) " · " + String.format("%.1f GB", option.sizeBytes / 1_073_741_824.0) else ""
                            Text(option.quality + size)
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { releaseSelection = null }) { Text("Cancel") } }
        )
    }
    playingTitle?.let { title ->
        NativePlayerScreen(title, onBack = { playingTitle = null }, initialSeason = playbackSeason, initialEpisode = playbackEpisode)
        return
    }
    selectedTitle?.let { title ->
        CinemaTitleDetailsScreen(
            title = title, catalog = catalog,
            onBack = { selectedTitle = null },
            onPlay = { season, episode ->
                playbackSeason = season; playbackEpisode = episode
                if (title.isAnime) downloadScope.launch {
                    try {
                        premium.authorizeAnimePlayback(title.mediaType, title.id, season, episode)
                        library.addToHistory(profile.id, title)
                        refresh++
                        playingTitle = title
                    } catch (e: Exception) { premiumGateMessage = e.message ?: "Vivid could not verify your Anime Premium membership." }
                } else {
                    downloadScope.launch { runCatching { library.addToHistory(profile.id, title); refresh++ } }
                    playingTitle = title
                }
            },
            onSave = { downloadScope.launch { library.addToWatchLater(profile.id, title); refresh++ } },
            onFavorite = { downloadScope.launch { library.addFavorite(profile.id, title); refresh++ } },
            onDownload = { requestDownload(title) },
            onDownloadSeason = requestSeasonDownload,
            onDownloadEpisode = requestEpisodeDownload,
            downloadNotice = downloadNotice,
            downloadBusy = downloadBusy
        )
        return
    }
    selectedOffline?.let { media ->
        NativeOfflinePlayerScreen(media.first, media.second, media.third) { selectedOffline = null }
        return
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Column {
                Text("VIVID", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Black, style = MaterialTheme.typography.titleLarge)
                Text(profile.name, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            }
            TextButton(onClick = onSwitchProfile) { Text("Switch profile") }
        }
        downloadNotice?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 18.dp, vertical = 4.dp)) }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (tab) {
                CinemaTab.HOME -> HomeContent(catalog, profile,
                    onSave = { title -> library.addToWatchLater(profile.id, title); refresh++ },
                    onFavorite = { title -> library.addFavorite(profile.id, title); refresh++ },
                    onDownload = requestDownload,
                    onPlay = { selectedTitle = it })
                CinemaTab.BROWSE -> NativeBrowseScreen(catalog, profile, onOpenTitle = { selectedTitle = it })
                CinemaTab.FOR_YOU -> NativeForYouScreen(catalog, profile, onOpenTitle = { selectedTitle = it })
                CinemaTab.NEWS -> NativeNewsroomScreen()
                CinemaTab.SEARCH -> SearchContent(catalog, profile, initialQuery = initialResume?.query.orEmpty(),
                    onSave = { title -> library.addToWatchLater(profile.id, title); refresh++ },
                    onFavorite = { title -> library.addFavorite(profile.id, title); refresh++ },
                    onDownload = requestDownload,
                    onPlay = { selectedTitle = it })
                CinemaTab.LIBRARY -> LibraryContent(library, profile, refresh)
                CinemaTab.DOWNLOADS -> NativeDownloadsScreen(
                    repository = downloads,
                    profileId = profile.id,
                    onPlay = { uri, title -> selectedOffline = Triple(uri, title, profile.id) },
                    onBack = { tab = CinemaTab.HOME }
                )
                CinemaTab.PREMIUM -> PremiumContent(premium)
                CinemaTab.PROFILE -> ProfileManagementScreen(profile, profileRepository, onProfileChanged, onSignOut)
            }
        }
        Row(Modifier.fillMaxWidth().background(Color(0xFF111318)).horizontalScroll(rememberScrollState()).padding(vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            CinemaTab.entries.forEach { item ->
                TextButton(onClick = { tab = item }) {
                    Text(item.label, color = if (tab == item) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        fontWeight = if (tab == item) FontWeight.Bold else FontWeight.Normal,
                        style = MaterialTheme.typography.labelSmall, maxLines = 1)
                }
            }
        }
    }
    premiumGateMessage?.let { message ->
        AlertDialog(
            onDismissRequest = { premiumGateMessage = null },
            title = { Text("Anime Premium") },
            text = { Text(message) },
            confirmButton = { TextButton(onClick = { premiumGateMessage = null; tab = CinemaTab.PREMIUM }) { Text("View Premium") } },
            dismissButton = { TextButton(onClick = { premiumGateMessage = null }) { Text("Not now") } }
        )
    }
}

@Composable
private fun HomeContent(catalog: NativeCatalogRepository, profile: NativeProfile, onSave: suspend (CinemaTitle) -> Unit, onFavorite: suspend (CinemaTitle) -> Unit, onDownload: (CinemaTitle) -> Unit, onPlay: (CinemaTitle) -> Unit) {
    var trending by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var movies by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var shows by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var anime by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(profile.id) {
        loading = true
        try {
            coroutineScope {
                val trendingTask = async { runCatching { catalog.filterForProfile(catalog.trending().titles, profile) }.getOrDefault(emptyList()) }
                val moviesTask = async { runCatching { catalog.filterForProfile(catalog.popularMovies().titles, profile) }.getOrDefault(emptyList()) }
                val showsTask = async { runCatching { catalog.filterForProfile(catalog.popularTv().titles, profile) }.getOrDefault(emptyList()) }
                val animeTask = async { if (profile.isKids) emptyList() else runCatching { catalog.anime().titles }.getOrDefault(emptyList()) }
                trending = trendingTask.await()
                movies = moviesTask.await()
                shows = showsTask.await()
                anime = animeTask.await()
            }
            error = if (trending.isEmpty() && movies.isEmpty() && shows.isEmpty()) "Vivid's catalogue is temporarily unavailable. Check your connection and retry." else null
        } catch (e: Exception) { error = e.message ?: "Vivid catalogue could not load." }
        finally { loading = false }
    }
    Column(Modifier.fillMaxSize().background(Color(0xFF080A0E))) {
        if (loading && trending.isEmpty()) CircularProgressIndicator(Modifier.padding(24.dp))
        error?.let { message ->
            Column(Modifier.fillMaxWidth().padding(18.dp)) {
                Text(message, color = MaterialTheme.colorScheme.error)
                TextButton(onClick = {
                    scope.launch {
                        loading = true
                        try {
                            trending = catalog.filterForProfile(catalog.trending().titles, profile)
                            movies = catalog.filterForProfile(catalog.popularMovies().titles, profile)
                            shows = catalog.filterForProfile(catalog.popularTv().titles, profile)
                            if (!profile.isKids) anime = catalog.anime().titles
                            error = null
                        } catch (e: Exception) { error = e.message ?: "Please try again." }
                        finally { loading = false }
                    }
                }) { Text("Retry catalogue") }
            }
        }
        val hero = trending.firstOrNull()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 14.dp)) {
            if (hero != null) item {
                Box(Modifier.fillMaxWidth().height(340.dp)) {
                    AsyncImage(hero.backdropUrl.ifBlank { hero.posterUrl }, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0x11000000), Color(0xFF080A0E)))))
                    Column(Modifier.align(androidx.compose.ui.Alignment.BottomStart).padding(20.dp)) {
                        Text(if (profile.isKids) "PICKED FOR YOUR FAMILY" else "VIVID SPOTLIGHT", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium, letterSpacing = 2.sp)
                        Text(hero.title, color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Black)
                        Text(hero.overview, color = Color(0xFFF4F2ED), maxLines = 2, style = MaterialTheme.typography.bodySmall)
                        Button(onClick = { onPlay(hero) }) { Text("Explore title") }
                    }
                }
            }
            item { GuestPosterRail(if (profile.isKids) "Made for your family" else "Trending now", trending, onPlay) }
            item { GuestPosterRail("Popular movies", movies, onPlay) }
            item { GuestPosterRail("Series to get lost in", shows, onPlay) }
            if (!profile.isKids) item { GuestPosterRail("Anime universe", anime, onPlay) }
            if (trending.isNotEmpty()) item {
                Text("Make it yours", color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(18.dp))
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                    TextButton(onClick = { scope.launch { runCatching { onSave(trending.first()) }.onFailure { error = it.message } } }) { Text("＋ Watch later") }
                    TextButton(onClick = { scope.launch { runCatching { onFavorite(trending.first()) }.onFailure { error = it.message } } }) { Text("♥ Favourite") }
                    TextButton(onClick = { onDownload(trending.first()) }) { Text("↓ Download") }
                }
            }
        }
    }
}

@Composable
private fun SearchContent(catalog: NativeCatalogRepository, profile: NativeProfile, initialQuery: String = "", onSave: suspend (CinemaTitle) -> Unit, onFavorite: suspend (CinemaTitle) -> Unit, onDownload: (CinemaTitle) -> Unit, onPlay: (CinemaTitle) -> Unit) {
    var query by remember(initialQuery) { mutableStateOf(initialQuery) }
    var titles by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val searchPrefs = remember(context, profile.id) { context.getSharedPreferences("vivid_native_search_${profile.id}", 0) }
    var recentQueries by remember(searchPrefs) { mutableStateOf(searchPrefs.getString("recent", "").orEmpty().split('\u001f').filter { it.isNotBlank() }.take(8)) }
    fun runSearch(value: String) {
        val clean = value.trim().take(120)
        if (clean.length < 2 || loading || (profile.isKids && !profile.kidsSearchEnabled)) return
        query = clean
        scope.launch {
            loading = true; error = null
            try {
                titles = catalog.filterForProfile(catalog.search(clean).titles, profile)
                recentQueries = (listOf(clean) + recentQueries.filterNot { it.equals(clean, true) }).take(8)
                searchPrefs.edit().putString("recent", recentQueries.joinToString("\u001f")).apply()
            } catch (e: Exception) { error = e.message ?: "Search failed." }
            finally { loading = false }
        }
    }
    LaunchedEffect(initialQuery) {
        if (initialQuery.trim().length >= 2) {
            loading = true
            try { titles = catalog.filterForProfile(catalog.search(initialQuery).titles, profile); error = null }
            catch (e: Exception) { error = e.message ?: "Search failed." }
            finally { loading = false }
        }
    }
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            label = { Text("Search movies and series") }, singleLine = true)
        if (profile.isKids && !profile.kidsSearchEnabled) Text("Search is disabled for this Kids profile by its parent.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
        Button(enabled = query.trim().length >= 2 && !loading && (!profile.isKids || profile.kidsSearchEnabled), onClick = { runSearch(query) }, modifier = Modifier.padding(horizontal = 16.dp)) { Text("Search Vivid") }
        if (query.isBlank() && recentQueries.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Recent searches", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                    TextButton(onClick = { recentQueries = emptyList(); searchPrefs.edit().remove("recent").apply() }) { Text("Clear") }
                }
                recentQueries.forEach { recent -> TextButton(onClick = { runSearch(recent) }) { Text(recent) } }
            }
        }
        if (loading) CircularProgressIndicator(Modifier.padding(24.dp))
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp)) }
        LazyColumn(Modifier.fillMaxSize()) {
            items(titles) { title ->
                TitleRow(title, onSave = { scope.launch { runCatching { onSave(title) }.onFailure { error = it.message } } }, onFavorite = { scope.launch { runCatching { onFavorite(title) }.onFailure { error = it.message } } }, onDownload = { onDownload(title) }, onPlay = { onPlay(title) })
            }
        }
    }
}

@Composable
private fun TitleRow(title: CinemaTitle, onSave: () -> Unit, onFavorite: () -> Unit, onDownload: () -> Unit, onPlay: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 7.dp)) {
        if (title.posterUrl.isNotBlank()) {
            AsyncImage(model = title.posterUrl, contentDescription = title.title,
                modifier = Modifier.width(88.dp).height(128.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
        } else {
            Surface(Modifier.width(88.dp).height(128.dp), shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
                Text("VIVID", modifier = Modifier.padding(16.dp))
            }
        }
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(title.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text(title.mediaType.uppercase() + " · " + title.year.ifBlank { "Release date TBA" } + " · ★ " + "%.1f".format(title.rating),
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            Spacer(Modifier.height(6.dp))
            Text(title.overview.ifBlank { "Discover this title on Vivid Cinema." }, maxLines = 3, style = MaterialTheme.typography.bodySmall)
            Spacer(Modifier.height(6.dp))
            Row {
                TextButton(onClick = onPlay) { Text("▶ Play") }
                TextButton(onClick = onSave) { Text("＋ Watch later") }
                TextButton(onClick = onFavorite) { Text("♥ Favourite") }
                TextButton(onClick = onDownload) { Text("↓ Download") }
            }
        }
    }
}

@Composable
private fun LibraryContent(library: NativeLibraryRepository, profile: NativeProfile, refresh: Int) {
    var favorites by remember { mutableStateOf<List<LibraryEntry>>(emptyList()) }
    var watchLater by remember { mutableStateOf<List<LibraryEntry>>(emptyList()) }
    var history by remember { mutableStateOf<List<LibraryEntry>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    LaunchedEffect(profile.id, refresh) {
        loading = true
        try { favorites = library.favorites(profile.id); watchLater = library.watchLater(profile.id); history = library.history(profile.id); error = null }
        catch (e: Exception) { error = e.message ?: "Your Vivid library could not load." }
        finally { loading = false }
    }
    Column(Modifier.fillMaxSize().padding(18.dp)) {
        Text("Your library", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("Saved to " + profile.name, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (loading) CircularProgressIndicator(Modifier.padding(20.dp))
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Text("Watch later · " + watchLater.size, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 16.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) { items(watchLater) { LibraryPoster(it) } }
        Text("Favourites · " + favorites.size, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 18.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) { items(favorites) { LibraryPoster(it) } }
        Text("Recently watched · " + history.size, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 18.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) { items(history) { LibraryPoster(it) } }
        if (!loading && watchLater.isEmpty() && favorites.isEmpty() && history.isEmpty()) Text("Your library is ready. Add titles from Discover or Search.")
    }
}

@Composable
private fun LibraryPoster(entry: LibraryEntry) {
    Column(Modifier.width(112.dp)) {
        val image = entry.posterPath.takeIf { it.startsWith("/") }?.let { "https://image.tmdb.org/t/p/w342" + it }
        if (image != null) AsyncImage(image, entry.title, Modifier.width(112.dp).height(160.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
        else Surface(Modifier.width(112.dp).height(160.dp), shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.surfaceVariant) {}
        Text(entry.title, style = MaterialTheme.typography.labelMedium, maxLines = 2)
    }
}

@Composable
private fun PremiumContent(repository: NativePremiumRepository) {
    var membership by remember { mutableStateOf<NativeMembership?>(null) }
    var pricing by remember { mutableStateOf<com.vividcinema.app.data.premium.NativePremiumPricing?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var country by remember { mutableStateOf("GH") }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(repository) {
        loading = true
        try { membership = repository.membership() }
        catch (e: Exception) { error = e.message ?: "Membership status is temporarily unavailable." }
        try { pricing = repository.pricing() }
        catch (e: Exception) { if (error == null) error = e.message ?: "Premium pricing is temporarily unavailable." }
        finally { loading = false }
    }
    val currency = when (country) { "GH" -> "GHS"; "KE" -> "KES"; "NG" -> "NGN"; "ZA" -> "ZAR"; else -> "USD" }
    val amount = pricing?.plans?.get(currency)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Vivid Anime Premium", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("Unlock the vast anime catalogue, with an experience built for anime fans. Movies and TV outside the premium anime catalogue remain free on Vivid.",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Surface(color = Color(0xFF111318), shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                Text("ANIME, WITHOUT LIMITS", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium, letterSpacing = 2.sp)
                Text("One membership. A whole anime universe.", color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("Premium anime playback and offline downloads where the provider has authorized them. Your membership is checked securely by Vivid.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                if (amount != null) Text(String.format(java.util.Locale.US, "%.2f %s / month", amount, currency), color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                else Text("Price for this billing region is not currently available.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (loading) CircularProgressIndicator()
        membership?.let {
            Surface(color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(if (it.active) "Premium is active" else "No active membership",
                        color = if (it.active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface, fontWeight = FontWeight.Bold)
                    Text("Status: " + it.status, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    it.currentPeriodEnd?.let { date -> Text("Current period ends: " + date, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    if (it.active) Text("Plan: " + it.planId + " · " + it.renewalMode, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        OutlinedTextField(country, { value -> country = value.uppercase().filter(Char::isLetter).take(2) },
            label = { Text("Billing country (2-letter code)") }, singleLine = true)
        if (pricing?.checkoutEnabled == false) Text(pricing?.checkoutMessage.orEmpty(), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        Button(onClick = {
            scope.launch {
                loading = true; error = null
                try {
                    val url = repository.startCheckout(country, "mobile_money")
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) { error = e.message ?: "Checkout could not be started." }
                finally { loading = false }
            }
        }, enabled = !loading && country in setOf("GH", "KE") && pricing?.checkoutEnabled == true && amount != null && membership?.active == false,
            modifier = Modifier.fillMaxWidth()) { Text("Subscribe with mobile money") }
        Button(onClick = {
            scope.launch {
                loading = true; error = null
                try {
                    val url = repository.startCheckout(country, "card")
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) { error = e.message ?: "Checkout could not be started." }
                finally { loading = false }
            }
        }, enabled = !loading && country.length == 2 && pricing?.checkoutEnabled == true && amount != null && membership?.active != true,
            modifier = Modifier.fillMaxWidth()) { Text("Subscribe with card") }
        Button(onClick = {
            scope.launch {
                loading = true; error = null
                try { membership = repository.membership(); pricing = repository.pricing() }
                catch (e: Exception) { error = e.message ?: "Refresh failed." }
                finally { loading = false }
            }
        }, enabled = !loading, modifier = Modifier.fillMaxWidth()) { Text("Refresh membership") }
        Text("Payments are processed by Paystack. Vivid confirms membership on its server after payment verification. Availability and payment methods depend on your billing country.",
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun ProfileContent(profile: NativeProfile, onSwitchProfile: () -> Unit, onSignOut: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Profile & account", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(profile.name, style = MaterialTheme.typography.titleLarge)
        Text(if (profile.isKids) "Kids profile · " + profile.kidsAgeBand else if (profile.isOwner) "Main profile" else "Viewing profile")
        Text("Content limits: " + profile.movieRatingLimit + " movies · " + profile.tvRatingLimit + " television",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Button(onClick = onSwitchProfile) { Text("Switch profile") }
        TextButton(onClick = onSignOut) { Text("Sign out") }
    }
}


@Composable
fun GuestCinemaScreen(
    catalog: NativeCatalogRepository,
    initialResume: GuestResumeState? = null,
    onSignIn: (GuestResumeState) -> Unit,
    onCreateAccount: (GuestResumeState) -> Unit
) {
    var tab by remember(initialResume?.tab) { mutableStateOf(initialResume?.tab ?: "Home") }
    var trending by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var movies by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var series by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var anime by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var selectedTitle by remember { mutableStateOf<CinemaTitle?>(null) }
    var playing by remember { mutableStateOf(false) }
    var details by remember { mutableStateOf<com.vividcinema.app.data.catalog.CinemaDetails?>(null) }
    var detailLoading by remember { mutableStateOf(false) }
    var detailError by remember { mutableStateOf<String?>(null) }
    var season by remember { mutableStateOf(1) }
    var episode by remember { mutableStateOf(1) }
    var seasonEpisodes by remember { mutableStateOf<List<CinemaEpisode>>(emptyList()) }
    var episodesLoading by remember { mutableStateOf(false) }
    var showJoinPrompt by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(catalog) {
        loading = true
        try {
            coroutineScope {
                val trendingTask = async { runCatching { catalog.trending().titles }.getOrDefault(emptyList()) }
                val moviesTask = async { runCatching { catalog.popularMovies().titles }.getOrDefault(emptyList()) }
                val seriesTask = async { runCatching { catalog.popularTv().titles }.getOrDefault(emptyList()) }
                val animeTask = async { runCatching { catalog.anime().titles }.getOrDefault(emptyList()) }
                trending = trendingTask.await()
                movies = moviesTask.await()
                series = seriesTask.await()
                anime = animeTask.await()
            }
            error = if (trending.isEmpty() && movies.isEmpty() && series.isEmpty() && anime.isEmpty()) "Vivid's catalogue is temporarily unavailable. Check your connection and retry." else null
        } catch (e: Exception) { error = e.message ?: "Vivid could not load the catalogue." }
        finally { loading = false }
    }
    val titleForDetails = selectedTitle
    LaunchedEffect(titleForDetails?.id, titleForDetails?.mediaType, season) {
        if (titleForDetails?.mediaType == "tv") {
            episodesLoading = true
            try {
                seasonEpisodes = catalog.seasonEpisodes(titleForDetails, season)
                if (seasonEpisodes.none { it.episodeNumber == episode }) {
                    episode = seasonEpisodes.firstOrNull()?.episodeNumber ?: 1
                }
            } catch (_: Exception) {
                seasonEpisodes = emptyList()
            } finally { episodesLoading = false }
        } else {
            seasonEpisodes = emptyList()
            episodesLoading = false
        }
    }
    LaunchedEffect(titleForDetails?.id, titleForDetails?.mediaType) {
        if (titleForDetails != null) {
            detailLoading = true
            details = null
            detailError = null
            try { details = catalog.details(titleForDetails) }
            catch (e: Exception) { detailError = e.message ?: "Title details are temporarily unavailable." }
            finally { detailLoading = false }
        }
    }
    selectedTitle?.let { title ->
        if (playing) {
            NativePlayerScreen(title, onBack = { playing = false }, initialSeason = season, initialEpisode = episode)
            return
        }
        GuestTitleDetails(
            title = title, details = details, loading = detailLoading, error = detailError,
            season = season, episode = episode, episodes = seasonEpisodes, episodesLoading = episodesLoading,
            onSeason = { season = it; episode = 1 },
            onEpisode = { episode = it },
            onBack = { selectedTitle = null; details = null; detailError = null },
            onPlay = { if (title.isAnime) showJoinPrompt = true else playing = true },
            onSave = { showJoinPrompt = true }
        )
        if (showJoinPrompt) AlertDialog(
            onDismissRequest = { showJoinPrompt = false },
            title = { Text(if (title.isAnime) "Anime Premium" else "Keep your Vivid favourites") },
            text = { Text(if (title.isAnime) "Anime Premium is required for this collection. Sign in to check your membership or join Vivid to subscribe. You can keep browsing as a guest." else "Create a free account or sign in to save this title and sync your personal library. You can keep browsing as a guest.") },
            confirmButton = { TextButton(onClick = { showJoinPrompt = false; onCreateAccount(GuestResumeState(title, tab, query)) }) { Text("Create account") } },
            dismissButton = { TextButton(onClick = { showJoinPrompt = false; onSignIn(GuestResumeState(title, tab, query)) }) { Text("Sign in") } }
        )
        return
    }
    Column(Modifier.fillMaxSize().background(Color(0xFF080A0E))) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Column {
                Text("VIVID", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Black, style = MaterialTheme.typography.titleLarge, letterSpacing = 3.sp)
                Text("CINEMA · GUEST", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            }
            TextButton(onClick = { onSignIn(GuestResumeState(selectedTitle, tab, query)) }) { Text("Sign in") }
        }
        when (tab) {
            "Browse" -> NativeBrowseScreen(catalog, NativeProfile("guest", "Guest", "aurora", false, false, true), onOpenTitle = { selectedTitle = it; details = null })
            "For You" -> NativeForYouScreen(catalog, NativeProfile("guest", "Guest", "aurora", false, false, true), onOpenTitle = { selectedTitle = it; details = null })
            "News" -> NativeNewsroomScreen()
            "Library" -> Column(Modifier.weight(1f).fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.Center) {
                Text("Your Vivid Library", color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("Sign in to sync your likes, watch-later list and viewing history across your devices. You can keep browsing and watching free titles as a guest.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(vertical = 12.dp))
                Button(onClick = { onCreateAccount(GuestResumeState(null, tab, query)) }, modifier = Modifier.fillMaxWidth()) { Text("Create free account") }
                TextButton(onClick = { onSignIn(GuestResumeState(null, tab, query)) }, modifier = Modifier.fillMaxWidth()) { Text("Sign in") }
            }
            "Search" -> Column(Modifier.weight(1f)) {
                OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), label = { Text("Search movies, series and anime") }, singleLine = true)
                Button(enabled = query.trim().length >= 2 && !searching, onClick = {
                    scope.launch {
                        searching = true
                        try { results = catalog.search(query).titles; error = null }
                        catch (e: Exception) { error = e.message ?: "Search failed." }
                        finally { searching = false }
                    }
                }, modifier = Modifier.padding(horizontal = 16.dp)) { Text("Search Vivid") }
                if (searching) CircularProgressIndicator(Modifier.padding(20.dp))
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp)) }
                LazyColumn(Modifier.weight(1f)) {
                    items(results, key = { it.mediaType + it.id }) { title ->
                        GuestCompactTitle(title) { selectedTitle = title; details = null }
                    }
                }
            }
            "Anime" -> Column(Modifier.weight(1f)) {
                Text("Anime on Vivid", color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(18.dp))
                Text("The vast anime collection is part of Anime Premium. Browse the catalogue; membership is required for premium playback.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 18.dp))
                LazyColumn { items(anime, key = { it.id }) { GuestCompactTitle(it) { selectedTitle = it; details = null } } }
            }
            "Premium" -> Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text("Vivid Anime Premium", color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("The vast anime catalogue is a premium experience. Vivid movies and TV outside that catalogue remain free.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                Surface(color = Color(0xFF111318), shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("ANIME, WITHOUT LIMITS", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                        Text("Discover your next obsession.", color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                        Text("Create an account or sign in to view your regional subscription options and check membership.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Button(onClick = { onCreateAccount(GuestResumeState(null, tab, query)) }, modifier = Modifier.fillMaxWidth()) { Text("Join Vivid") }
                TextButton(onClick = { onSignIn(GuestResumeState(null, tab, query)) }, modifier = Modifier.fillMaxWidth()) { Text("Already a member? Sign in") }
            }
            "Join" -> Column(Modifier.weight(1f).padding(24.dp), verticalArrangement = Arrangement.Center) {
                Text("Make Vivid yours.", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("Create a free account to keep your favourites, watchlist and viewing progress together. Anime Premium is optional.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                Button(onClick = { onCreateAccount(GuestResumeState(null, tab, query)) }, modifier = Modifier.fillMaxWidth()) { Text("Create your free account") }
                TextButton(onClick = { onSignIn(GuestResumeState(null, tab, query)) }) { Text("Already a member? Sign in") }
            }
            else -> {
                LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(bottom = 12.dp)) {
                    if (loading) item { CircularProgressIndicator(Modifier.padding(24.dp)) }
                    error?.let { message ->
                        item {
                            Column(Modifier.padding(18.dp)) {
                                Text(message, color = MaterialTheme.colorScheme.error)
                                TextButton(onClick = {
                                    scope.launch {
                                        loading = true
                                        try {
                                            trending = catalog.trending().titles
                                            movies = catalog.popularMovies().titles
                                            series = catalog.popularTv().titles
                                            anime = catalog.anime().titles
                                            error = null
                                        } catch (e: Exception) { error = e.message ?: "Please try again." }
                                        finally { loading = false }
                                    }
                                }) { Text("Retry catalogue") }
                            }
                        }
                    }
                    val hero = trending.firstOrNull()
                    if (hero != null) item {
                        Box(Modifier.fillMaxWidth().height(390.dp)) {
                            AsyncImage(hero.backdropUrl.ifBlank { hero.posterUrl }, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0x22000000), Color(0xEE080A0E), Color(0xFF080A0E)))))
                            Column(Modifier.align(androidx.compose.ui.Alignment.BottomStart).padding(22.dp)) {
                                Text("FEATURED THIS WEEK", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium, letterSpacing = 2.sp)
                                Text(hero.title, color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Black, maxLines = 2)
                                Text(hero.overview, color = Color(0xFFF4F2ED), maxLines = 3, style = MaterialTheme.typography.bodySmall)
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Button(onClick = { selectedTitle = hero; details = null }) { Text("Explore title") }
                                    TextButton(onClick = { showJoinPrompt = true }) { Text("＋ My List") }
                                }
                            }
                        }
                    }
                    item { GuestPosterRail("Trending now", trending) { selectedTitle = it; details = null } }
                    item { GuestPosterRail("Popular movies", movies) { selectedTitle = it; details = null } }
                    item { GuestPosterRail("Series worth your time", series) { selectedTitle = it; details = null } }
                    item { GuestPosterRail("Anime universe", anime) { selectedTitle = it; details = null } }
                }
            }
        }
        Row(Modifier.fillMaxWidth().background(Color(0xFF111318)).horizontalScroll(rememberScrollState()).padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            listOf("Home", "Browse", "For You", "Search", "Library", "News", "Anime", "Premium", "Join").forEach { item ->
                TextButton(onClick = { tab = item }) {
                    Text(item, color = if (tab == item) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        fontWeight = if (tab == item) FontWeight.Bold else FontWeight.Normal)
                }
            }
        }
    }
    if (showJoinPrompt) AlertDialog(
        onDismissRequest = { showJoinPrompt = false },
        title = { Text("Keep your Vivid favourites") },
        text = { Text(if (selectedTitle?.isAnime == true) "Anime Premium is required for this collection. Sign in to check your membership or join Vivid to subscribe. You can keep browsing as a guest." else "Create a free account or sign in to save this title and sync your personal library. You can keep browsing as a guest.") },
        confirmButton = { TextButton(onClick = { showJoinPrompt = false; onCreateAccount(GuestResumeState(selectedTitle, tab, query)) }) { Text("Create account") } },
        dismissButton = { TextButton(onClick = { showJoinPrompt = false; onSignIn(GuestResumeState(selectedTitle, tab, query)) }) { Text("Sign in") } }
    )
}

@Composable
private fun GuestPosterRail(title: String, titles: List<CinemaTitle>, onSelect: (CinemaTitle) -> Unit) {
    Column(Modifier.padding(top = 18.dp)) {
        Text(title, color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 18.dp, vertical = 8.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(horizontal = 18.dp)) {
            items(titles.take(20), key = { it.mediaType + it.id }) { item ->
                Column(Modifier.width(116.dp)) {
                    AsyncImage(item.posterUrl, contentDescription = item.title, modifier = Modifier.fillMaxWidth().height(166.dp).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Crop)
                    Text(item.title, color = Color.White, style = MaterialTheme.typography.labelMedium, maxLines = 2, modifier = Modifier.padding(top = 5.dp))
                    Text(item.year + " · " + item.mediaType.uppercase(), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                    TextButton(onClick = { onSelect(item) }, contentPadding = PaddingValues(0.dp)) { Text("Details") }
                }
            }
        }
    }
}

@Composable
private fun GuestCompactTitle(title: CinemaTitle, onSelect: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        AsyncImage(title.posterUrl, contentDescription = title.title, modifier = Modifier.width(76.dp).height(112.dp).clip(RoundedCornerShape(9.dp)), contentScale = ContentScale.Crop)
        Column(Modifier.weight(1f)) {
            Text(title.title, color = Color.White, fontWeight = FontWeight.Bold)
            Text(title.year + " · " + title.mediaType.uppercase() + " · ★ " + "%.1f".format(title.rating), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            Text(title.overview, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = onSelect) { Text("View details") }
        }
    }
}

@Composable
private fun GuestTitleDetails(
    title: CinemaTitle,
    details: com.vividcinema.app.data.catalog.CinemaDetails?,
    loading: Boolean,
    error: String?,
    season: Int,
    episode: Int,
    episodes: List<CinemaEpisode>,
    episodesLoading: Boolean,
    onSeason: (Int) -> Unit,
    onEpisode: (Int) -> Unit,
    onBack: () -> Unit,
    onPlay: () -> Unit,
    onSave: () -> Unit
) {
    BackHandler(onBack = onBack)
    Column(Modifier.fillMaxSize().background(Color(0xFF080A0E))) {
        Box(Modifier.fillMaxWidth().height(270.dp)) {
            AsyncImage(title.backdropUrl.ifBlank { title.posterUrl }, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0x22000000), Color(0xFF080A0E)))))
            TextButton(onClick = onBack, modifier = Modifier.padding(12.dp)) { Text("‹ Back", color = Color.White) }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title.title, color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
            Text(title.year + " · " + title.mediaType.uppercase() + " · ★ " + "%.1f".format(title.rating), color = MaterialTheme.colorScheme.primary)
            if (loading) CircularProgressIndicator()
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            details?.let {
                if (it.tagline.isNotBlank()) Text("“" + it.tagline + "”", color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(it.genres.joinToString("  ·  "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (it.runtimeMinutes != null) Text(it.runtimeMinutes.toString() + " min · " + it.status, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (it.creators.isNotEmpty()) Text("Created by " + it.creators.joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (it.cast.isNotEmpty()) Text("Cast  ·  " + it.cast.joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (title.mediaType == "tv" && it.seasons.isNotEmpty()) {
                    Text("Choose a season", color = Color.White, fontWeight = FontWeight.Bold)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        it.seasons.forEach { number ->
                            androidx.compose.material3.FilterChip(selected = season == number, onClick = { onSeason(number) }, label = { Text("Season " + number) })
                        }
                    }
                    Text("Episodes", color = Color.White, fontWeight = FontWeight.Bold)
                    if (episodesLoading) CircularProgressIndicator()
                    if (!episodesLoading && episodes.isEmpty()) Text("Episode details are temporarily unavailable.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    episodes.forEach { item ->
                        Row(
                            Modifier.fillMaxWidth()
                                .background(if (episode == item.episodeNumber) Color(0xFF202A1B) else Color(0xFF111318), RoundedCornerShape(12.dp))
                                .clickable { onEpisode(item.episodeNumber) }
                                .padding(9.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            if (item.stillUrl.isNotBlank()) AsyncImage(item.stillUrl, item.name,
                                Modifier.width(104.dp).height(66.dp).clip(RoundedCornerShape(8.dp)), contentScale = ContentScale.Crop)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text("E${item.episodeNumber} · ${item.name}", color = Color.White, fontWeight = FontWeight.SemiBold)
                                Text(listOfNotNull(item.airDate.takeIf { it.isNotBlank() }, item.runtimeMinutes?.let { "$it min" }).joinToString(" · "),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                                if (item.overview.isNotBlank()) Text(item.overview, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 2, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
            Text(title.overview, color = Color(0xFFF4F2ED), style = MaterialTheme.typography.bodyMedium)
            Button(onClick = onPlay, modifier = Modifier.fillMaxWidth()) { Text(if (title.mediaType == "tv") "Play S$season · E$episode" else "Play now") }
            TextButton(onClick = onSave, modifier = Modifier.fillMaxWidth()) { Text("＋ Add to My List") }
        }
    }
}


@Composable
private fun CinemaTitleDetailsScreen(
    title: CinemaTitle,
    catalog: NativeCatalogRepository,
    onBack: () -> Unit,
    onPlay: (Int, Int) -> Unit,
    onSave: () -> Unit,
    onFavorite: () -> Unit,
    onDownload: () -> Unit,
    onDownloadSeason: (Int) -> Unit,
    onDownloadEpisode: (Int, Int, String) -> Unit,
    downloadNotice: String?,
    downloadBusy: Boolean
) {
    var details by remember(title.id, title.mediaType) { mutableStateOf<com.vividcinema.app.data.catalog.CinemaDetails?>(null) }
    var loading by remember(title.id, title.mediaType) { mutableStateOf(true) }
    var error by remember(title.id, title.mediaType) { mutableStateOf<String?>(null) }
    var season by remember(title.id) { mutableStateOf(1) }
    var episode by remember(title.id) { mutableStateOf(1) }
    var seasonEpisodes by remember(title.id) { mutableStateOf<List<CinemaEpisode>>(emptyList()) }
    var episodesLoading by remember(title.id) { mutableStateOf(false) }
    BackHandler(onBack = onBack)
    LaunchedEffect(title.id, title.mediaType) {
        try { details = catalog.details(title) }
        catch (e: Exception) { error = e.message ?: "Title details are temporarily unavailable." }
        finally { loading = false }
    }
    LaunchedEffect(title.id, title.mediaType, season) {
        if (title.mediaType == "tv") {
            episodesLoading = true
            try {
                seasonEpisodes = catalog.seasonEpisodes(title, season)
                if (seasonEpisodes.none { it.episodeNumber == episode }) {
                    episode = seasonEpisodes.firstOrNull()?.episodeNumber ?: 1
                }
            } catch (_: Exception) {
                seasonEpisodes = emptyList()
            } finally { episodesLoading = false }
        } else {
            seasonEpisodes = emptyList()
        }
    }
    Column(Modifier.fillMaxSize().background(Color(0xFF080A0E))) {
        Box(Modifier.fillMaxWidth().height(280.dp)) {
            AsyncImage(title.backdropUrl.ifBlank { title.posterUrl }, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0x22000000), Color(0xFF080A0E)))))
            TextButton(onClick = onBack, modifier = Modifier.padding(10.dp)) { Text("‹ Back", color = Color.White) }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title.title, color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
            downloadNotice?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall) }
            Text(title.year + " · " + title.mediaType.uppercase() + " · ★ " + "%.1f".format(title.rating) + if (title.isAnime) " · ANIME PREMIUM" else "",
                color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
            if (loading) CircularProgressIndicator()
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            details?.let { info ->
                if (info.tagline.isNotBlank()) Text("“" + info.tagline + "”", color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(info.genres.joinToString("  ·  "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (info.runtimeMinutes != null) Text(info.runtimeMinutes.toString() + " min · " + info.status, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (info.creators.isNotEmpty()) Text("Created by " + info.creators.joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (info.cast.isNotEmpty()) Text("Cast · " + info.cast.joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (title.mediaType == "tv" && info.seasons.isNotEmpty()) {
                    Text("Seasons", color = Color.White, fontWeight = FontWeight.Bold)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        info.seasons.forEach { number ->
                            androidx.compose.material3.FilterChip(selected = season == number, onClick = { season = number; episode = 1 }, label = { Text("Season " + number) })
                        }
                    }
                    OutlinedButton(onClick = { onDownloadSeason(season) }, enabled = !downloadBusy, modifier = Modifier.fillMaxWidth()) {
                        Text("↓ Download Season $season")
                    }
                    Text("Episodes", color = Color.White, fontWeight = FontWeight.Bold)
                    if (episodesLoading) CircularProgressIndicator()
                    if (!episodesLoading && seasonEpisodes.isEmpty()) Text("Episode details are temporarily unavailable.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    seasonEpisodes.forEach { item ->
                        Row(
                            Modifier.fillMaxWidth()
                                .background(if (episode == item.episodeNumber) Color(0xFF202A1B) else Color(0xFF111318), RoundedCornerShape(12.dp))
                                .clickable { episode = item.episodeNumber }
                                .padding(9.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            if (item.stillUrl.isNotBlank()) AsyncImage(item.stillUrl, item.name,
                                Modifier.width(104.dp).height(66.dp).clip(RoundedCornerShape(8.dp)), contentScale = ContentScale.Crop)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text("E${item.episodeNumber} · ${item.name}", color = Color.White, fontWeight = FontWeight.SemiBold)
                                Text(listOfNotNull(item.airDate.takeIf { it.isNotBlank() }, item.runtimeMinutes?.let { "$it min" }).joinToString(" · "),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                                if (item.overview.isNotBlank()) Text(item.overview, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 2, style = MaterialTheme.typography.bodySmall)
                                TextButton(onClick = { onDownloadEpisode(season, item.episodeNumber, item.name) }, enabled = !downloadBusy) {
                                    Text("↓ Download episode")
                                }
                            }
                        }
                    }
                }
            }
            Text(title.overview, color = Color(0xFFF4F2ED), style = MaterialTheme.typography.bodyMedium)
            Button(onClick = { onPlay(season, episode) }, modifier = Modifier.fillMaxWidth()) { Text(if (title.isAnime) "Unlock with Anime Premium" else if (title.mediaType == "tv") "Play S$season · E$episode" else "Play now") }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                TextButton(onClick = onSave) { Text("＋ Watch later") }
                TextButton(onClick = onFavorite) { Text("♥ Favourite") }
                TextButton(onClick = onDownload, enabled = !downloadBusy) { Text("↓ Download") }
            }
        }
    }
}
