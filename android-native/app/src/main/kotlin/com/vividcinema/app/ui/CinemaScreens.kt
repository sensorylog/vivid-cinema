package com.vividcinema.app.ui

import android.content.Intent
import android.net.Uri

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import coil.compose.AsyncImage
import com.vividcinema.app.data.catalog.CinemaTitle
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.download.OfflineReleaseOption
import com.vividcinema.app.data.catalog.NativeCatalogRepository
import com.vividcinema.app.data.library.LibraryEntry
import com.vividcinema.app.data.library.NativeLibraryRepository
import com.vividcinema.app.data.premium.NativeMembership
import com.vividcinema.app.data.premium.NativePremiumRepository
import com.vividcinema.app.data.profile.NativeProfile
import com.vividcinema.app.data.profile.NativeProfileRepository
import kotlinx.coroutines.launch

private enum class CinemaTab(val label: String) { HOME("Home"), SEARCH("Search"), LIBRARY("My Vivid"), DOWNLOADS("Downloads"), PREMIUM("Premium"), PROFILE("Profile") }

@Composable
fun NativeCinemaScreen(profile: NativeProfile, catalog: NativeCatalogRepository, library: NativeLibraryRepository,
    premium: NativePremiumRepository, downloads: NativeDownloadRepository, profileRepository: NativeProfileRepository,
    onSwitchProfile: () -> Unit, onSignOut: () -> Unit, onProfileChanged: () -> Unit) {
    var tab by remember { mutableStateOf(CinemaTab.HOME) }
    var refresh by remember { mutableStateOf(0) }
    var selectedTitle by remember { mutableStateOf<CinemaTitle?>(null) }
    var selectedOffline by remember { mutableStateOf<Triple<String, String, String>?>(null) }
    var downloadNotice by remember { mutableStateOf<String?>(null) }
    var downloadBusy by remember { mutableStateOf(false) }
    var releaseSelection by remember { mutableStateOf<Pair<CinemaTitle, List<OfflineReleaseOption>>?>(null) }
    val downloadScope = rememberCoroutineScope()
    val startDownload: (CinemaTitle, String) -> Unit = { title, releaseId ->
        downloadScope.launch {
            downloadBusy = true
            downloadNotice = "Authorizing your download…"
            try {
                val grant = downloads.authorizeOffline(title.mediaType + ":" + title.id, profile.id, releaseId)
                when (grant.sourceType) {
                    "magnet" -> downloads.enqueueAuthorizedTorrent(grant)
                    "https" -> downloads.enqueueAuthorizedFile(grant)
                    "hls", "dash" -> downloads.enqueueAuthorizedAdaptive(grant)
                    else -> error("This provider's download format is not supported.")
                }
                downloadNotice = "Added to My Downloads."
            } catch (error: Exception) {
                downloadNotice = error.message ?: "Offline download is unavailable for this title."
            } finally { downloadBusy = false }
        }
    }
    val requestDownload: (CinemaTitle) -> Unit = { title ->
        downloadScope.launch {
            downloadBusy = true
            downloadNotice = "Checking available download qualities…"
            try {
                val options = downloads.availableOfflineReleases(title.mediaType + ":" + title.id, profile.id)
                if (options.size == 1) startDownload(title, options.first().id)
                else {
                    releaseSelection = title to options
                    downloadNotice = null
                }
            } catch (error: Exception) {
                downloadNotice = error.message ?: "No approved offline releases are available."
            } finally { downloadBusy = false }
        }
    }
    selectedTitle?.let { title ->
        NativePlayerScreen(title) { selectedTitle = null }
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
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
            CinemaTab.entries.forEach { item ->
                TextButton(onClick = { tab = item }) {
                    Text(item.label, color = if (tab == item) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        fontWeight = if (tab == item) FontWeight.Bold else FontWeight.Normal)
                }
            }
        }
        when (tab) {
            CinemaTab.HOME -> HomeContent(catalog, profile,
                onSave = { title -> library.addToWatchLater(profile.id, title); refresh++ },
                onFavorite = { title -> library.addFavorite(profile.id, title); refresh++ },
                onDownload = requestDownload,
                onPlay = { selectedTitle = it })
            CinemaTab.SEARCH -> SearchContent(catalog, profile,
                onSave = { title -> library.addToWatchLater(profile.id, title); refresh++ },
                onFavorite = { title -> library.addFavorite(profile.id, title); refresh++ },
                onDownload = requestDownload,
                onPlay = { selectedTitle = it })
            CinemaTab.LIBRARY -> LibraryContent(library, profile, refresh)
            CinemaTab.DOWNLOADS -> NativeDownloadsScreen(downloads, profile.id) { uri, title -> selectedOffline = Triple(uri, title, profile.id) }
            CinemaTab.PREMIUM -> PremiumContent(premium)
            CinemaTab.PROFILE -> ProfileManagementScreen(profile, profileRepository, onProfileChanged)
        }
    }
    releaseSelection?.let { (title, options) ->
        AlertDialog(
            onDismissRequest = { releaseSelection = null },
            title = { Text("Choose download quality") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(title.title, style = MaterialTheme.typography.titleSmall)
                    options.forEach { option ->
                        TextButton(onClick = {
                            releaseSelection = null
                            startDownload(title, option.id)
                        }, modifier = Modifier.fillMaxWidth()) {
                            val size = if (option.sizeBytes > 0) " · " + String.format("%.1f GB", option.sizeBytes / 1_073_741_824.0) else ""
                            Text(option.quality + size + " · " + option.sourceType.uppercase())
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { releaseSelection = null }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun HomeContent(catalog: NativeCatalogRepository, profile: NativeProfile, onSave: suspend (CinemaTitle) -> Unit, onFavorite: suspend (CinemaTitle) -> Unit, onDownload: (CinemaTitle) -> Unit, onPlay: (CinemaTitle) -> Unit) {
    var titles by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(profile.id) {
        loading = true
        try { titles = catalog.filterForProfile(catalog.trending().titles, profile); error = null }
        catch (e: Exception) { error = e.message ?: "Vivid catalogue could not load." }
        finally { loading = false }
    }
    Column(Modifier.fillMaxSize()) {
        Text(if (profile.isKids) "Made for your family" else "Discover something great", style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp))
        Text("Trending this week", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 18.dp))
        when {
            loading -> CircularProgressIndicator(Modifier.padding(24.dp))
            error != null -> Column(Modifier.padding(20.dp)) {
                Text(error!!)
                Button(onClick = {
                    scope.launch {
                        try {
                            titles = catalog.filterForProfile(catalog.trending().titles, profile)
                            error = null
                        } catch (e: Exception) {
                            error = e.message ?: "Vivid catalogue could not load."
                        }
                    }
                }) { Text("Retry") }
            }
            else -> LazyColumn(Modifier.fillMaxSize()) {
                items(titles) { title ->
                    TitleRow(title, onSave = { scope.launch { runCatching { onSave(title) }.onFailure { error = it.message } } }, onFavorite = { scope.launch { runCatching { onFavorite(title) }.onFailure { error = it.message } } }, onDownload = { onDownload(title) }, onPlay = { onPlay(title) })
                }
            }
        }
    }
}

@Composable
private fun SearchContent(catalog: NativeCatalogRepository, profile: NativeProfile, onSave: suspend (CinemaTitle) -> Unit, onFavorite: suspend (CinemaTitle) -> Unit, onDownload: (CinemaTitle) -> Unit, onPlay: (CinemaTitle) -> Unit) {
    var query by remember { mutableStateOf("") }
    var titles by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            label = { Text("Search movies and series") }, singleLine = true)
        if (profile.isKids && !profile.kidsSearchEnabled) Text("Search is disabled for this Kids profile by its parent.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp))
        Button(enabled = query.trim().length >= 2 && !loading && (!profile.isKids || profile.kidsSearchEnabled), onClick = {
            scope.launch {
                loading = true; error = null
                try { titles = catalog.filterForProfile(catalog.search(query).titles, profile) }
                catch (e: Exception) { error = e.message ?: "Search failed." }
                finally { loading = false }
            }
        }, modifier = Modifier.padding(horizontal = 16.dp)) { Text("Search Vivid") }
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
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    LaunchedEffect(profile.id, refresh) {
        loading = true
        try { favorites = library.favorites(profile.id); watchLater = library.watchLater(profile.id); error = null }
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
        if (!loading && watchLater.isEmpty() && favorites.isEmpty()) Text("Your library is ready. Add titles from Discover or Search.")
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
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var country by remember { mutableStateOf("GH") }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(repository) {
        try { membership = repository.membership() }
        catch (e: Exception) { error = e.message ?: "Premium status is unavailable." }
        finally { loading = false }
    }
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Vivid Anime Premium", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text("The vast anime catalogue is a Premium experience. The rest of Vivid remains free.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (loading) CircularProgressIndicator()
        membership?.let {
            Text(if (it.active) "Membership active" else "No active membership",
                color = if (it.active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
            Text("Status: " + it.status)
            it.currentPeriodEnd?.let { date -> Text("Current period ends: " + date) }
            if (it.active) Text("Plan: " + it.planId + " · " + it.renewalMode)
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        OutlinedTextField(country, { value -> country = value.uppercase().filter(Char::isLetter).take(2) },
            label = { Text("Billing country (2-letter code)") }, singleLine = true)
        Button(onClick = {
            scope.launch {
                loading = true; error = null
                try {
                    val url = repository.startCheckout(country, "mobile_money")
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) { error = e.message ?: "Checkout could not be started." }
                finally { loading = false }
            }
        }, enabled = !loading && country.length == 2) { Text("Subscribe with mobile money") }
        Button(onClick = {
            scope.launch {
                loading = true; error = null
                try {
                    val url = repository.startCheckout(country, "card")
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (e: Exception) { error = e.message ?: "Checkout could not be started." }
                finally { loading = false }
            }
        }, enabled = !loading && country.length == 2) { Text("Subscribe with card") }
        Button(onClick = { scope.launch { loading = true; error = null; try { membership = repository.membership() } catch (e: Exception) { error = e.message } finally { loading = false } } }) { Text("Refresh membership") }
        Text("Checkout opens on Paystack's secure payment page. Your membership is confirmed by Vivid's server after payment verification.", color = MaterialTheme.colorScheme.onSurfaceVariant)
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
    onSignIn: () -> Unit,
    onCreateAccount: () -> Unit
) {
    var searchMode by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var titles by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var selectedTitle by remember { mutableStateOf<CinemaTitle?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(searchMode) {
        if (!searchMode) {
            loading = true
            error = null
            try { titles = catalog.trending().titles }
            catch (e: Exception) { error = e.message ?: "Vivid catalogue could not load." }
            finally { loading = false }
        }
    }
    selectedTitle?.let { title ->
        NativePlayerScreen(title) { selectedTitle = null }
        return
    }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text("VIVID", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Black, style = MaterialTheme.typography.titleLarge)
                Text("Browsing as Guest", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            }
            TextButton(onClick = onSignIn) { Text("Sign in") }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { searchMode = false }) { Text("Discover") }
            TextButton(onClick = { searchMode = true }) { Text("Search") }
            TextButton(onClick = onCreateAccount) { Text("Join Vivid") }
        }
        if (searchMode) {
            OutlinedTextField(
                value = query, onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                label = { Text("Search movies and series") }, singleLine = true
            )
            Button(
                onClick = {
                    if (query.trim().length >= 2) scope.launch {
                        loading = true; error = null
                        try { titles = catalog.search(query).titles }
                        catch (e: Exception) { error = e.message ?: "Search is temporarily unavailable." }
                        finally { loading = false }
                    }
                },
                enabled = query.trim().length >= 2,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
            ) { Text("Search") }
        } else {
            Text("Discover something great", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp))
            Text("Trending this week", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 18.dp))
        }
        when {
            loading -> CircularProgressIndicator(Modifier.padding(24.dp))
            error != null -> Column(Modifier.padding(20.dp)) {
                Text(error!!, color = MaterialTheme.colorScheme.error)
                Button(onClick = {
                    scope.launch {
                        loading = true
                        try { titles = if (searchMode) catalog.search(query).titles else catalog.trending().titles; error = null }
                        catch (e: Exception) { error = e.message ?: "Please try again." }
                        finally { loading = false }
                    }
                }) { Text("Try again") }
            }
            titles.isEmpty() -> Text("No titles found. Try another search.", modifier = Modifier.padding(20.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            else -> LazyColumn(Modifier.fillMaxSize()) {
                items(titles, key = { it.mediaType + "-" + it.id }) { title ->
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        AsyncImage(
                            model = title.posterUrl, contentDescription = title.title,
                            modifier = Modifier.width(76.dp).height(112.dp).clip(RoundedCornerShape(10.dp)),
                            contentScale = ContentScale.Crop
                        )
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(title.title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                            Text(listOf(title.year, title.mediaType.uppercase(), if (title.rating > 0) "★ " + String.format("%.1f", title.rating) else "").filter { it.isNotBlank() }.joinToString(" · "),
                                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                            Text(title.overview.ifBlank { "Discover this title on Vivid Cinema." }, maxLines = 3, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            TextButton(onClick = { selectedTitle = title }) { Text("View and watch") }
                        }
                    }
                }
            }
        }
    }
}
