package com.vividcinema.app.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.vividcinema.app.data.catalog.CinemaTitle
import com.vividcinema.app.data.catalog.NativeCatalogRepository
import com.vividcinema.app.data.profile.NativeProfile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

private val DiscoveryBg = androidx.compose.ui.graphics.Color(0xFF080A0E)
private val DiscoveryAccent = androidx.compose.ui.graphics.Color(0xFFC7FF55)

@Composable
internal fun NativeBrowseScreen(
    catalog: NativeCatalogRepository,
    profile: NativeProfile,
    onOpenTitle: (CinemaTitle) -> Unit
) {
    var type by remember { mutableStateOf("All") }
    var genre by remember { mutableStateOf("Any genre") }
    var year by remember { mutableStateOf("Any year") }
    var sort by remember { mutableStateOf("Popular") }
    var rating by remember { mutableStateOf("Any rating") }
    var region by remember { mutableStateOf("Global") }
    var mood by remember { mutableStateOf("Any mood") }
    var runtime by remember { mutableStateOf("Any length") }
    var page by remember { mutableIntStateOf(1) }
    var titles by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var trending by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var movies by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var shows by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var anime by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var totalPages by remember { mutableIntStateOf(1) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val genreOptions = listOf("Any genre" to "", "Action" to "28", "Adventure" to "12", "Animation" to "16", "Comedy" to "35", "Crime" to "80", "Documentary" to "99", "Drama" to "18", "Fantasy" to "14", "Horror" to "27", "Mystery" to "9648", "Romance" to "10749", "Science fiction" to "878", "Thriller" to "53")
    val yearOptions = listOf("Any year" to "") + (2026 downTo 1970).map { it.toString() to it.toString() }
    val sortOptions = listOf("Popular" to "popularity.desc", "Top rated" to "vote_average.desc", "Newest" to "primary_release_date.desc", "Oldest" to "primary_release_date.asc")
    val ratingOptions = listOf("Any rating" to "", "8+" to "8", "7+" to "7", "6+" to "6", "5+" to "5")
    val regionOptions = listOf("Global" to "", "Ghana" to "GH", "Nigeria" to "NG", "US" to "US", "UK" to "GB", "Canada" to "CA", "Australia" to "AU", "India" to "IN")
    val moodOptions = listOf("Any mood" to "", "Relax" to "relax", "Intense" to "intense", "Funny" to "funny", "Romantic" to "romantic", "Thoughtful" to "thoughtful", "Escapist" to "escapist", "Scary" to "scary", "Emotional" to "emotional", "Fast-paced" to "fast", "Late-night" to "late")
    val runtimeOptions = listOf("Any length" to "", "Under 90 min" to "short", "90–120 min" to "standard", "Over 120 min" to "long", "Under 30 min" to "quickEpisode", "30–60 min" to "episode", "Over 60 min" to "longEpisode")
    val hasFilters = genre != "Any genre" || year != "Any year" || sort != "Popular" || rating != "Any rating" || region != "Global" || mood != "Any mood" || runtime != "Any length"
    LaunchedEffect(profile.id) {
        loading = true
        try {
            val data = kotlinx.coroutines.coroutineScope {
                val t = kotlinx.coroutines.async { catalog.filterForProfile(catalog.trending().titles, profile) }
                val m = kotlinx.coroutines.async { catalog.filterForProfile(catalog.popularMovies().titles, profile) }
                val s = kotlinx.coroutines.async { catalog.filterForProfile(catalog.popularTv().titles, profile) }
                val a = kotlinx.coroutines.async { if (profile.isKids) emptyList() else catalog.anime().titles }
                listOf(t.await(), m.await(), s.await(), a.await())
            }
            trending = data[0]; movies = data[1]; shows = data[2]; anime = data[3]
            error = null
        } catch (e: Exception) { error = e.message ?: "Browse could not load." }
        finally { loading = false }
    }
    LaunchedEffect(type, genre, year, sort, rating, region, mood, runtime, page, profile.id) {
        if (type == "All" && !hasFilters) { titles = emptyList(); return@LaunchedEffect }
        if (type == "Anime") {
            loading = true
            try {
                val results = catalog.anime(page).titles
                titles = results
                totalPages = 500
                error = null
            } catch (e: Exception) { error = e.message ?: "Anime catalogue could not load." }
            finally { loading = false }
            return@LaunchedEffect
        }
        loading = true
        try {
            val kind = if (type == "TV Shows") "tv" else "movie"
            val params = mutableMapOf<String, String>()
            val genreId = genreOptions.firstOrNull { it.first == genre }?.second.orEmpty()
            if (genreId.isNotBlank()) params["with_genres"] = genreId
            if (year != "Any year") params[if (kind == "movie") "primary_release_year" else "first_air_date_year"] = year
            params["sort_by"] = sortOptions.first { it.first == sort }.second
            ratingOptions.firstOrNull { it.first == rating }?.second?.takeIf { it.isNotBlank() }?.let { params["vote_average.gte"] = it }
            regionOptions.firstOrNull { it.first == region }?.second?.takeIf { it.isNotBlank() }?.let { params["with_origin_country"] = it }
            val moodGenre = when (mood) {
                "Relax" -> "35,10751"; "Intense" -> "28,53,80"; "Funny" -> "35"; "Romantic" -> "10749"
                "Thoughtful" -> "18,9648,99"; "Escapist" -> "12,14,878"; "Scary" -> "27"
                "Emotional" -> "18,10749"; "Fast-paced" -> "28,53"; "Late-night" -> "27,9648,53"; else -> ""
            }
            if (moodGenre.isNotBlank()) params["with_genres"] = listOfNotNull(genreId.takeIf { it.isNotBlank() }, moodGenre).joinToString(",")
            when (runtime) {
                "Under 90 min" -> { params["with_runtime.lte"] = "89"; if (kind == "movie") params["with_runtime.gte"] = "1" }
                "90–120 min" -> { params["with_runtime.gte"] = "90"; params["with_runtime.lte"] = "120" }
                "Over 120 min" -> params["with_runtime.gte"] = "121"
                "Under 30 min" -> { params["with_runtime.lte"] = "29"; if (kind == "tv") params["with_runtime.gte"] = "1" }
                "30–60 min" -> { params["with_runtime.gte"] = "30"; params["with_runtime.lte"] = "60" }
                "Over 60 min" -> params["with_runtime.gte"] = "61"
            }
            if (region != "Global") params["watch_region"] = regionOptions.first { it.first == region }.second
            if (type == "All") {
                val pages = kotlinx.coroutines.coroutineScope {
                    val movieTask = kotlinx.coroutines.async { catalog.discover("movie", page, params) }
                    val tvTask = kotlinx.coroutines.async { catalog.discover("tv", page, params) }
                    listOf(movieTask.await(), tvTask.await())
                }
                titles = catalog.filterForProfile((pages[0].titles + pages[1].titles).sortedByDescending { it.rating }, profile)
                totalPages = minOf(pages[0].totalPages, pages[1].totalPages).coerceAtLeast(1)
            } else {
                val result = catalog.discover(kind, page, params)
                titles = catalog.filterForProfile(result.titles, profile)
                totalPages = result.totalPages.coerceAtLeast(1)
            }
            error = null
        } catch (e: Exception) { error = e.message ?: "Browse results could not load." }
        finally { loading = false }
    }
    val categories = listOf("All", "Movies", "TV Shows", "Anime")
    LazyColumn(modifier = Modifier.fillMaxSize().background(DiscoveryBg), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 12.dp)) {
                Text("BROWSE", color = DiscoveryAccent, letterSpacing = 3.sp, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text("Find something to watch.", color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("Explore Vivid's catalogue by type, genre, year, mood and more.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        item {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                categories.filterNot { it == "Anime" && profile.isKids }.forEach { item ->
                    FilterChip(type == item, onClick = { type = item; page = 1 }, label = { Text(item) })
                }
            }
        }
        item {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    NativeFilterMenu(genre, "Genre", genreOptions) { genre = it; page = 1 }
                    NativeFilterMenu(year, "Year", yearOptions) { year = it; page = 1 }
                    NativeFilterMenu(sort, "Sort", sortOptions) { sort = it; page = 1 }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    NativeFilterMenu(rating, "Rating", ratingOptions) { rating = it; page = 1 }
                    NativeFilterMenu(region, "Region", regionOptions) { region = it; page = 1 }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    NativeFilterMenu(mood, "Mood", moodOptions) { mood = it; page = 1 }
                    NativeFilterMenu(runtime, "Runtime", runtimeOptions) { runtime = it; page = 1 }
                    TextButton(onClick = { genre = "Any genre"; year = "Any year"; sort = "Popular"; rating = "Any rating"; region = "Global"; mood = "Any mood"; runtime = "Any length"; type = "All"; page = 1 }) { Text("Reset") }
                }
            }
        }
        if (loading) item { CircularProgressIndicator(Modifier.padding(22.dp)) }
        error?.let { message ->
            item { Column(Modifier.padding(20.dp)) { Text(message, color = MaterialTheme.colorScheme.error); TextButton(onClick = { page++ }) { Text("Try again") } } }
        }
        if (type == "All" && !hasFilters) {
            if (trending.isNotEmpty()) item { DiscoveryPosterRail("Trending now", trending, onOpenTitle) }
            if (movies.isNotEmpty()) item { DiscoveryPosterRail("Popular movies", movies, onOpenTitle) }
            if (shows.isNotEmpty()) item { DiscoveryPosterRail("Series to get lost in", shows, onOpenTitle) }
            if (anime.isNotEmpty()) item { DiscoveryPosterRail("Anime universe", anime, onOpenTitle) }
        } else {
            item { Text(if (type == "All") "Movies" else type, color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 20.dp, top = 18.dp, bottom = 8.dp)) }
            items(titles, key = { it.mediaType + ":" + it.id }) { title ->
                Row(Modifier.fillMaxWidth().clickable { onOpenTitle(title) }.padding(horizontal = 18.dp, vertical = 7.dp)) {
                    AsyncImage(title.posterUrl, title.title, Modifier.width(84.dp).height(122.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
                    Column(Modifier.weight(1f).padding(start = 12.dp, top = 5.dp)) {
                        Text(title.title, color = MaterialTheme.colorScheme.onBackground, fontWeight = FontWeight.SemiBold)
                        Text(title.mediaType.uppercase() + " · " + title.year + " · ★ " + "%.1f".format(title.rating), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                        Text(title.overview, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 5.dp))
                    }
                }
            }
            if (!loading) item {
                Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { page = (page - 1).coerceAtLeast(1) }, enabled = page > 1) { Text("Previous") }
                    Text("Page $page of $totalPages", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    TextButton(onClick = { page = (page + 1).coerceAtMost(totalPages) }, enabled = page < totalPages) { Text("Next") }
                }
            }
        }
    }
}

@Composable
private fun NativeFilterMenu(
    selected: String,
    label: String,
    options: List<Pair<String, String>>,
    onSelected: (String) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { expanded = true }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 5.dp)) {
            Text(if (selected == "Any genre" || selected == "Any year" || selected == "Any rating" || selected == "Global" || selected == "Any mood" || selected == "Any length" || selected == "Popular") label else selected, maxLines = 1, style = MaterialTheme.typography.labelSmall)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(option.first) }, onClick = { onSelected(option.first); expanded = false })
            }
        }
    }
}

@Composable
internal fun NativeForYouScreen(
    catalog: NativeCatalogRepository,
    profile: NativeProfile,
    onOpenTitle: (CinemaTitle) -> Unit
) {
    var mood by remember { mutableStateOf("Surprise me") }
    var titles by remember { mutableStateOf<List<CinemaTitle>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val moods = listOf("Surprise me", "Feel-good", "Action", "Romance", "Mystery", "Adventure")
    LaunchedEffect(profile.id, mood) {
        loading = true
        try {
            val source = when (mood) {
                "Action" -> catalog.search("action").titles
                "Romance" -> catalog.search("romance").titles
                "Mystery" -> catalog.search("mystery").titles
                "Adventure" -> catalog.search("adventure").titles
                "Feel-good" -> catalog.search("comedy").titles
                else -> catalog.trending().titles
            }
            titles = catalog.filterForProfile(source, profile).distinctBy { it.mediaType + ":" + it.id }
            error = null
        } catch (e: Exception) { error = e.message ?: "Your recommendations are unavailable." }
        finally { loading = false }
    }
    LazyColumn(Modifier.fillMaxSize().background(DiscoveryBg), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Column(Modifier.padding(20.dp)) {
                Text("VIVID INTELLIGENCE", color = DiscoveryAccent, letterSpacing = 2.5.sp, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text("Made for your mood.", color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("Choose a feeling and let Vivid find something worth watching.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        item {
            Column(Modifier.padding(horizontal = 16.dp)) {
                moods.chunked(3).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        row.forEach { item ->
                            FilterChip(selected = mood == item, onClick = { mood = item }, label = { Text(item) })
                        }
                    }
                }
            }
        }
        if (loading) item { CircularProgressIndicator(Modifier.padding(22.dp)) }
        error?.let { item { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(20.dp)) } }
        if (!loading && titles.isEmpty() && error == null) item { Text("Nothing matched this mood yet. Try another.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(20.dp)) }
        items(titles, key = { it.mediaType + ":" + it.id }) { title ->
            Row(Modifier.fillMaxWidth().clickable { onOpenTitle(title) }.padding(horizontal = 18.dp, vertical = 7.dp)) {
                AsyncImage(title.posterUrl, title.title, Modifier.width(88.dp).height(128.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
                Column(Modifier.weight(1f).padding(start = 12.dp, top = 5.dp)) {
                    Text(title.title, color = MaterialTheme.colorScheme.onBackground, fontWeight = FontWeight.Bold)
                    Text("${title.mediaType.uppercase()} · ${title.year} · ★ ${"%.1f".format(title.rating)}", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                    Text(title.overview, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 6.dp))
                    Text("Discover title →", color = DiscoveryAccent, modifier = Modifier.padding(top = 8.dp))
                }
            }
        }
    }
}

private data class EditorialArticle(
    val id: String, val headline: String, val publisher: String, val sourceUrl: String,
    val publishedAt: String, val category: String, val region: String, val summary: String, val imageUrl: String, val imageFallbackUrl: String
)

@Composable
internal fun NativeNewsroomScreen() {
    val context = LocalContext.current
    var articles by remember { mutableStateOf<List<EditorialArticle>>(emptyList()) }
    var category by remember { mutableStateOf("all") }
    var region by remember { mutableStateOf("all") }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableStateOf(0) }
    LaunchedEffect(retry) {
        loading = true
        try {
            articles = withContext(Dispatchers.IO) {
                val connection = (URL("https://vivid-cinema.pages.dev/data/news-feed.json").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 9000; readTimeout = 12000; setRequestProperty("Accept", "application/json")
                }
                try {
                    if (connection.responseCode !in 200..299) throw IllegalStateException("Newsroom feed returned HTTP ${connection.responseCode}")
                    val root = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
                    val list = root.optJSONArray("articles") ?: throw IllegalStateException("Newsroom feed is empty")
                    buildList {
                        for (index in 0 until list.length()) {
                            val item = list.optJSONObject(index) ?: continue
                            val headline = item.optString("headline").trim()
                            val url = item.optString("sourceUrl")
                            if (headline.isBlank() || !url.startsWith("https://")) continue
                            val image = item.optString("imageUrl")
                            add(EditorialArticle(item.optString("id"), headline, item.optString("publisher"), url,
                                item.optString("publishedAt"), item.optString("category"), item.optString("region"),
                                item.optString("summary"), if (image.startsWith("./")) "https://vivid-cinema.pages.dev/" + image.removePrefix("./") else image, item.optString("imageFallbackUrl")))
                        }
                    }
                } finally { connection.disconnect() }
            }
            error = null
        } catch (e: Exception) { error = e.message ?: "The Vivid Newsroom is temporarily unavailable." }
        finally { loading = false }
    }
    val categories = listOf("all", "film", "television", "streaming", "music", "gaming", "anime", "box-office", "festivals", "celebrity", "awards", "business")
    val regions = listOf("all", "hollywood", "india", "africa", "asia", "europe", "latin-america", "middle-east")
    val visible = articles.filter { (category == "all" || it.category.equals(category, true)) && (region == "all" || it.region.equals(region, true)) }
    LazyColumn(Modifier.fillMaxSize().background(DiscoveryBg), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Column(Modifier.padding(20.dp)) {
                Text("VIVID · NEWSROOM", color = DiscoveryAccent, letterSpacing = 2.5.sp, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text("Stories behind the screen.", color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("Entertainment, culture, releases and discoveries from around the world.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    categories.forEach { item -> FilterChip(category == item, onClick = { category = item }, label = { Text(if (item == "all") "Latest" else item.replace('-', ' ').replaceFirstChar { it.uppercase() }) }) }
                }
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    regions.forEach { item -> FilterChip(region == item, onClick = { region = item }, label = { Text(if (item == "all") "Global" else item.replace('-', ' ').replaceFirstChar { it.uppercase() }) }) }
                }
            }
        }
        if (loading) item { CircularProgressIndicator(Modifier.padding(22.dp)) }
        error?.let { message ->
            item { Column(Modifier.padding(20.dp)) { Text(message, color = MaterialTheme.colorScheme.error); TextButton(onClick = { retry++ }) { Text("Try again") } } }
        }
        items(visible, key = { it.id }) { article ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 9.dp)) {
                val articleImage = listOf(article.imageUrl, article.imageFallbackUrl).firstOrNull { candidate ->
                    candidate.startsWith("https://") && candidate.substringBefore('?').lowercase().let { path ->
                        listOf(".jpg", ".jpeg", ".png", ".webp", ".avif").any(path::endsWith)
                    }
                }
                if (articleImage != null) {
                    AsyncImage(articleImage, article.headline, Modifier.fillMaxWidth().height(178.dp).clip(RoundedCornerShape(16.dp)), contentScale = ContentScale.Crop)
                }
                Text("${article.category.uppercase()} · ${article.publisher}", color = DiscoveryAccent, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 9.dp))
                Text(article.headline, color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 4.dp))
                Text(article.summary, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 5.dp))
                TextButton(onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(article.sourceUrl))) }) { Text("Read at ${article.publisher.ifBlank { "source" }}  →") }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = .35f))
            }
        }
    }
}

@Composable
private fun DiscoveryPosterRail(title: String, titles: List<CinemaTitle>, onOpen: (CinemaTitle) -> Unit) {
    Column(Modifier.padding(top = 18.dp)) {
        Text(title, color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 18.dp, vertical = 8.dp))
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            items(titles, key = { it.mediaType + ":" + it.id }) { item ->
                Column(Modifier.width(116.dp).clickable { onOpen(item) }) {
                    AsyncImage(item.posterUrl, item.title, Modifier.fillMaxWidth().height(166.dp).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Crop)
                    Text(item.title, color = MaterialTheme.colorScheme.onBackground, style = MaterialTheme.typography.labelMedium, maxLines = 2, modifier = Modifier.padding(top = 6.dp))
                    Text(item.year, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}
