package com.vividcinema.app.ui

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.http.SslError
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.vividcinema.app.data.catalog.CinemaTitle
import com.vividcinema.app.data.catalog.NativeAnimeIdResolver
import com.vividcinema.app.data.catalog.NativeAnimeIds

private enum class NativePlayerTab { PLAYER_ONE, PLAYER_TWO }
private data class EmbedServer(val id: String, val name: String)
private val PLAYER_ONE_SERVERS = listOf(
    EmbedServer("vidapi", "VidAPI · Primary"), EmbedServer("vidsrc", "VidSrc"),
    EmbedServer("embedwave", "EmbedWave"), EmbedServer("vidfast", "VidFast"),
    EmbedServer("ezvidapi", "ezvidapi"), EmbedServer("embedapistream", "Embed API Stream"),
    EmbedServer("moviesapi", "MoviesAPI"), EmbedServer("vidlink", "VidLink"),
    EmbedServer("vidplus", "VidPlus"), EmbedServer("vidking", "VidKing")
)
private val PLAYER_TWO_SERVERS = listOf(
    EmbedServer("moviesapi", "Bard · MoviesAPI"), EmbedServer("vidsrc-embed", "Xayah · VidSrc Embed"),
    EmbedServer("cinesrc", "Ekko · CineSRC"), EmbedServer("vidfast", "Naafiri · VidFast"),
    EmbedServer("vidlink", "Ryze · VidLink")
)
private val ANIME_PLAYER_TWO_SERVERS = listOf(
    EmbedServer("anixo", "AniXo"), EmbedServer("anilink", "AniLink"),
    EmbedServer("megaplay", "MegaPlay"), EmbedServer("megavid", "Megavid"),
    EmbedServer("megaflix", "MegaFlix")
)

@Composable
fun NativePlayerScreen(title: CinemaTitle, onBack: () -> Unit, initialSeason: Int = 1, initialEpisode: Int = 1) {
    var activeTab by remember { mutableStateOf(NativePlayerTab.PLAYER_ONE) }
    var serverOne by remember { mutableStateOf("vidapi") }
    var serverTwo by remember(title.id) { mutableStateOf(if (title.isAnime) "anixo" else "moviesapi") }
    var seasonText by remember(title.id, initialSeason) { mutableStateOf(initialSeason.toString()) }
    var episodeText by remember(title.id, initialEpisode) { mutableStateOf(initialEpisode.toString()) }
    var statusOne by remember { mutableStateOf("Choose a server to begin playback.") }
    var statusTwo by remember { mutableStateOf("Choose a server to begin playback.") }
    var reloadOne by remember { mutableStateOf(0) }
    var reloadTwo by remember { mutableStateOf(0) }
    var playerTwoStarted by remember(title.id) { mutableStateOf(false) }
    var animeIds by remember(title.id) { mutableStateOf(NativeAnimeIds()) }
    var animeLookupComplete by remember(title.id) { mutableStateOf(!title.isAnime) }
    var animeTrack by remember(title.id) { mutableStateOf("sub") }
    LaunchedEffect(title.id, title.title, title.isAnime) {
        if (title.isAnime) {
            animeLookupComplete = false
            animeIds = runCatching { NativeAnimeIdResolver.resolve(title.title) }.getOrDefault(NativeAnimeIds())
            animeLookupComplete = true
        }
    }
    val season = seasonText.toIntOrNull()?.coerceIn(1, 100) ?: 1
    val episode = episodeText.toIntOrNull()?.coerceIn(1, 10000) ?: 1
    val urlOne = remember(title.id, title.mediaType, serverOne, season, episode) { buildPlayerOneUrl(serverOne, title, season, episode) }
    val urlTwo = remember(title.id, title.mediaType, serverTwo, season, episode, activeTab, playerTwoStarted, animeIds, animeTrack) {
        if (activeTab == NativePlayerTab.PLAYER_TWO && playerTwoStarted) {
            if (title.isAnime) buildAnimePlayerTwoUrl(serverTwo, animeIds, episode, animeTrack)
            else buildPlayerTwoUrl(serverTwo, title, season, episode)
        } else ""
    }
    BackHandler { onBack() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = onBack) { Text("Back") }
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(title.title, maxLines = 1, style = MaterialTheme.typography.titleMedium)
                Text(title.mediaType.uppercase() + " · " + title.year, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall)
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (activeTab == NativePlayerTab.PLAYER_ONE) Button(onClick = { activeTab = NativePlayerTab.PLAYER_ONE }, modifier = Modifier.weight(1f)) { Text("Player 1") }
            else OutlinedButton(onClick = { activeTab = NativePlayerTab.PLAYER_ONE }, modifier = Modifier.weight(1f)) { Text("Player 1") }
            if (activeTab == NativePlayerTab.PLAYER_TWO) Button(onClick = { activeTab = NativePlayerTab.PLAYER_TWO }, modifier = Modifier.weight(1f)) { Text("Player 2") }
            else OutlinedButton(onClick = { activeTab = NativePlayerTab.PLAYER_TWO }, modifier = Modifier.weight(1f)) { Text("Player 2") }
        }
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).padding(top = 8.dp).background(androidx.compose.ui.graphics.Color.Black)) {
            NativeEmbedWebView(urlOne, activeTab == NativePlayerTab.PLAYER_ONE, reloadOne) { statusOne = it }
            NativeEmbedWebView(urlTwo, activeTab == NativePlayerTab.PLAYER_TWO, reloadTwo) { statusTwo = it }
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(if (activeTab == NativePlayerTab.PLAYER_ONE) "PLAYER 1 · VIVID PRIMARY SOURCES" else "PLAYER 2 · ADDITIONAL EMBED SOURCES",
                style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            if (title.mediaType == "tv") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(seasonText, { seasonText = it.filter(Char::isDigit).take(3) }, modifier = Modifier.weight(1f), label = { Text("Season") }, singleLine = true)
                    OutlinedTextField(episodeText, { episodeText = it.filter(Char::isDigit).take(4) }, modifier = Modifier.weight(1f), label = { Text("Episode") }, singleLine = true)
                }
            }
            val servers = when {
                activeTab == NativePlayerTab.PLAYER_ONE && title.isAnime -> listOf(PLAYER_ONE_SERVERS.first())
                activeTab == NativePlayerTab.PLAYER_TWO && title.isAnime -> ANIME_PLAYER_TWO_SERVERS
                activeTab == NativePlayerTab.PLAYER_ONE -> PLAYER_ONE_SERVERS
                else -> PLAYER_TWO_SERVERS
            }
            val selected = if (activeTab == NativePlayerTab.PLAYER_ONE) serverOne else serverTwo
            if (activeTab == NativePlayerTab.PLAYER_TWO && title.isAnime) {
                Text("ANIME AUDIO", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (animeTrack == "sub") Button(onClick = { animeTrack = "sub"; if (playerTwoStarted) reloadTwo++ }, modifier = Modifier.weight(1f)) { Text("Sub") }
                    else OutlinedButton(onClick = { animeTrack = "sub"; if (playerTwoStarted) reloadTwo++ }, modifier = Modifier.weight(1f)) { Text("Sub") }
                    if (animeTrack == "dub") Button(onClick = { animeTrack = "dub"; if (playerTwoStarted) reloadTwo++ }, modifier = Modifier.weight(1f)) { Text("Dub") }
                    else OutlinedButton(onClick = { animeTrack = "dub"; if (playerTwoStarted) reloadTwo++ }, modifier = Modifier.weight(1f)) { Text("Dub") }
                }
                Text(
                    when {
                        !animeLookupComplete -> "Finding the AniList and MAL IDs needed by anime providers…"
                        animeIds.aniListId.isBlank() && animeIds.malId.isBlank() -> "Anime provider IDs could not be matched. Player 1 remains available."
                        else -> "Choose an anime server. Sub and dub availability depends on the provider."
                    },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall
                )
            }
            if (activeTab == NativePlayerTab.PLAYER_TWO && !playerTwoStarted) {
                Button(
                    onClick = {
                        playerTwoStarted = true
                        statusTwo = if (title.isAnime && !animeLookupComplete) "Looking up anime provider IDs…"
                            else "Loading Player 2…"
                    },
                    enabled = !title.isAnime || (animeLookupComplete && (animeIds.aniListId.isNotBlank() || animeIds.malId.isNotBlank())),
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Start playback") }
            }
            servers.chunked(2).forEach { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    pair.forEach { item ->
                        val blocked = activeTab == NativePlayerTab.PLAYER_TWO && title.id == 1477104L && item.id in setOf("cinesrc", "vidfast")
                        val click = {
                            if (activeTab == NativePlayerTab.PLAYER_ONE) { serverOne = item.id; statusOne = "Loading " + item.name + "…" }
                            else { serverTwo = item.id; playerTwoStarted = true; statusTwo = "Loading " + item.name + "…" }
                        }
                        if (selected == item.id) Button(onClick = click, enabled = !blocked, modifier = Modifier.weight(1f)) { Text(if (blocked) item.name + " · unavailable" else item.name) }
                        else OutlinedButton(onClick = click, enabled = !blocked, modifier = Modifier.weight(1f)) { Text(if (blocked) item.name + " · unavailable" else item.name) }
                    }
                    if (pair.size == 1) Box(Modifier.weight(1f))
                }
            }
            val activeStatus = if (activeTab == NativePlayerTab.PLAYER_ONE) statusOne else statusTwo
            Text(activeStatus, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            if (activeStatus.contains("could not load", ignoreCase = true) || activeStatus.contains("secure connection", ignoreCase = true)) {
                Button(onClick = {
                    val next = (servers.indexOfFirst { it.id == selected }.coerceAtLeast(0) + 1) % servers.size
                    if (activeTab == NativePlayerTab.PLAYER_ONE) {
                        serverOne = servers[next].id; reloadOne++; statusOne = "Trying " + servers[next].name + "…"
                    } else {
                        serverTwo = servers[next].id; playerTwoStarted = true; reloadTwo++; statusTwo = "Trying " + servers[next].name + "…"
                    }
                }, modifier = Modifier.fillMaxWidth()) { Text("Try next player server") }
            }
            OutlinedButton(onClick = { if (activeTab == NativePlayerTab.PLAYER_ONE) reloadOne++ else reloadTwo++ }) { Text("Reload selected player") }
            Text("Vivid loads the same third-party embed players used by the website. Playback controls, quality, audio tracks and subtitles are supplied by the selected provider. Open its CC or Subtitles menu during playback; if a provider fails, use Try next player server.",
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun NativeEmbedWebView(url: String, visible: Boolean, reloadKey: Int, onStatus: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val container = remember(context) { FrameLayout(context) }
    val webView = remember(context) {
        WebView(context).apply {
            setBackgroundColor(android.graphics.Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.loadsImagesAutomatically = true
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            val playerWebView = this
            webChromeClient = object : WebChromeClient() {
                private var customView: View? = null
                private var customViewCallback: WebChromeClient.CustomViewCallback? = null
                override fun onShowCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
                    if (view == null) return
                    customView = view
                    customViewCallback = callback
                    playerWebView.visibility = View.GONE
                    container.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                }
                override fun onHideCustomView() {
                    customView?.let { container.removeView(it) }
                    customView = null
                    customViewCallback?.onCustomViewHidden()
                    customViewCallback = null
                    playerWebView.visibility = View.VISIBLE
                }
            }
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, pageUrl: String?, favicon: Bitmap?) { onStatus("Connecting to the selected third-party player…") }
                override fun onPageFinished(view: WebView?, pageUrl: String?) { onStatus("Player page loaded. If playback does not begin, try another server.") }
                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: android.webkit.WebResourceError?) {
                    if (request?.isForMainFrame == true) onStatus("This provider could not load. Check your connection or switch servers.")
                }
                override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                    handler?.cancel()
                    onStatus("The provider's secure connection could not be verified.")
                }
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val scheme = request?.url?.scheme?.lowercase()
                    return scheme != "https" && scheme != "about" && scheme != "data" && scheme != "blob"
                }
            }
        }.also { view ->
            container.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
    }
    DisposableEffect(webView, container, lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> if (container.visibility == View.VISIBLE) webView.onResume()
                Lifecycle.Event.ON_PAUSE -> webView.onPause()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            webView.stopLoading()
            webView.loadUrl("about:blank")
            webView.onPause()
            container.removeAllViews()
            webView.destroy()
        }
    }
    AndroidView(factory = { container }, modifier = Modifier.fillMaxSize(), update = { root ->
        root.visibility = if (visible) View.VISIBLE else View.GONE
        if (visible) webView.onResume() else webView.onPause()
        val requestKey = url + "#" + reloadKey
        // Do not start hidden providers. This avoids duplicate network/video work
        // when switching between Vivid's two independent player systems.
        if (visible && url.isNotBlank() && webView.tag != requestKey) {
            webView.tag = requestKey
            webView.loadUrl(url, mapOf("Referer" to "https://vivid-cinema.pages.dev/"))
        }
    })
}

private fun buildPlayerOneUrl(server: String, title: CinemaTitle, season: Int, episode: Int): String {
    val id = title.id.toString()
    val type = title.mediaType
    val path = if (type == "tv") "/tv/" + id + "/" + season + "/" + episode else "/movie/" + id
    val episodePath = if (type == "tv") "/tv/" + id + "/" + season + "/" + episode else "/movie/" + id
    return when (server) {
        "vidapi" -> "https://vaplayer.ru/embed" + episodePath + "?autoplay=1&controls=1&overlay=1"
        "vidsrc" -> "https://vidsrc.sh/embed" + episodePath + "?ds_lang=en"
        "vidlink" -> "https://vidlink.pro" + episodePath + "?primaryColor=e50914&secondaryColor=1b1b1b&iconColor=ffffff&title=false&poster=false&autoplay=true"
        "embedwave" -> "https://embedwave.cc/embed" + episodePath + "?autoplay=true"
        "vidfast" -> "https://vidfast.to/embed" + episodePath
        "ezvidapi" -> "https://ezvidapi.com/embed" + episodePath
        "embedapistream" -> "https://watch.embed-api.stream/embed" + episodePath
        "moviesapi" -> "https://moviesapi.to" + path + "?theme=e50914"
        "vidplus" -> "https://player.vidplus.to/embed" + episodePath + "?autoplay=true&primarycolor=e50914&secondarycolor=171717&iconcolor=ffffff"
        "vidking" -> "https://www.vidking.net/embed" + episodePath + "?color=e50914&autoPlay=true"
        else -> ""
    }
}

private fun buildAnimePlayerTwoUrl(server: String, ids: NativeAnimeIds, episode: Int, track: String): String {
    val ep = episode.coerceIn(1, 10000)
    val audio = if (track == "dub") "dub" else "sub"
    val ani = ids.aniListId
    val mal = ids.malId
    return when (server) {
        "anixo" -> when {
            ani.isNotBlank() -> "https://anixo.buzz/embed/ani/$ani/$ep?track=$audio"
            mal.isNotBlank() -> "https://anixo.buzz/embed/mal/$mal/$ep?track=$audio"
            else -> ""
        }
        "anilink" -> if (ani.isNotBlank()) "https://anilink.cc/watch/$ani/$ep?variant=$audio" else ""
        "megaplay" -> when {
            ani.isNotBlank() -> "https://ani.megaplay.su/ani/$ani/$ep/$audio"
            mal.isNotBlank() -> "https://ani.megaplay.su/mal/$mal/$ep/$audio"
            else -> ""
        }
        "megavid" -> when {
            ani.isNotBlank() -> "https://megavid.buzz/ani/$ani/$ep/$audio"
            mal.isNotBlank() -> "https://megavid.buzz/mal/$mal/$ep/$audio"
            else -> ""
        }
        "megaflix" -> when {
            ani.isNotBlank() -> "https://megaflix.buzz/stream/ani/$ani/$ep/$audio"
            mal.isNotBlank() -> "https://megaflix.buzz/stream/mal/$mal/$ep/$audio"
            else -> ""
        }
        else -> ""
    }
}

private fun buildPlayerTwoUrl(server: String, title: CinemaTitle, season: Int, episode: Int): String {
    val id = title.id.toString()
    return when (server) {
        "moviesapi" -> if (title.mediaType == "tv") "https://moviesapi.to/tv/" + id + "-" + season + "-" + episode else "https://moviesapi.to/movie/" + id
        "vidsrc-embed" -> if (title.mediaType == "tv") "https://vidsrc-embed.ru/embed/tv?tmdb=" + id + "&season=" + season + "&episode=" + episode + "&autoplay=1" else "https://vidsrc-embed.ru/embed/movie?tmdb=" + id + "&autoplay=1"
        "cinesrc" -> if (title.mediaType == "tv") "https://cinesrc.st/embed/tv/" + id + "?s=" + season + "&e=" + episode + "&autoplay=true&autonext=true&prioritize=true&lastserver=wave" else "https://cinesrc.st/embed/movie/" + id + "?autoplay=true&prioritize=true&lastserver=wave"
        "vidfast" -> if (title.mediaType == "tv") "https://vidfast.vc/tv/" + id + "/" + season + "/" + episode + "?autoPlay=true" else "https://vidfast.vc/movie/" + id + "?autoPlay=true"
        "vidlink" -> if (title.mediaType == "tv") "https://vidlink.pro/tv/" + id + "/" + season + "/" + episode + "?title=true&poster=true&autoplay=true&nextbutton=true" else "https://vidlink.pro/movie/" + id + "?title=true&poster=true&autoplay=true"
        else -> ""
    }
}
