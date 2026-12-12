package com.vividcinema.app.ui

import android.graphics.Color as AndroidColor
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.vividcinema.app.core.playback.PlaybackUrlBuilder
import com.vividcinema.app.data.watchrooms.WatchRoomLobby
import com.vividcinema.app.data.watchrooms.WatchRoomPlaybackSnapshot
import kotlinx.coroutines.delay
import kotlin.math.abs

private class WatchRoomFullscreenClient(
    private val container: FrameLayout,
    private val webView: WebView,
    private val bridge: WatchRoomPlayerBridge,
    private val onFullscreenChanged: (Boolean) -> Unit
) : WebChromeClient() {
    override fun onReceivedTitle(view: WebView?, title: String?) {
        if (title == "vivid-room-ready") { bridge.onReady(); return }
        if (title?.startsWith("vivid-room-event|") == true) {
            val parts = title.split("|", limit = 4)
            if (parts.size == 4) bridge.onPlayerEvent(parts[2], parts[3])
        }
    }

    private var customView: View? = null
    private var customViewCallback: CustomViewCallback? = null

    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        if (customView != null) { callback.onCustomViewHidden(); return }
        customView = view
        customViewCallback = callback
        container.removeView(webView)
        container.addView(view, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ))
        onFullscreenChanged(true)
    }

    override fun onHideCustomView() {
        val activeView = customView ?: return
        container.removeView(activeView)
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        if (webView.parent == null) container.addView(webView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ))
        onFullscreenChanged(false)
    }

    fun exitFullscreen() = onHideCustomView()
}
private class WatchRoomPlayerBridge(private val onEvent: (String, Double) -> Unit) {
    fun onPlayerEvent(eventName: String, value: String) {
        val safeEvent = when (eventName.take(32)) {
            "timeupdate" -> "time"
            else -> eventName.take(32)
        }
        val safeValue = value.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0
        onEvent(safeEvent, safeValue)
    }

    fun onReady() {
        onEvent("ready", 0.0)
    }
}

@Composable
fun WatchRoomSynchronizedPlayerScreen(
    lobby: WatchRoomLobby,
    playback: WatchRoomPlaybackSnapshot?,
    vm: VividViewModel,
    appCheckToken: String,
    onBack: () -> Unit
) {
    val screening = lobby.activeScreening
    if (screening == null) {
        Column(Modifier.fillMaxSize().padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("No active screening", style = MaterialTheme.typography.headlineSmall)
            OutlinedButton(onClick = onBack) { Text("Back to Watch Room") }
        }
        return
    }

    val isHost = playback?.role == "host"
    val canControl = isHost || lobby.allowGuestPlaybackControl
    val isPlayerTwo = lobby.selectedPlayerId == "player2" && lobby.selectedProviderId == "cinesrc"
    val selectedPlayerLabel = if (isPlayerTwo) "Player 2 · CineSRC" else "Player 1 · BingeAPI"
    val providerOrigin = if (isPlayerTwo) "https://cinesrc.st" else "https://bingeapi.st"
    val playerUrl = remember(screening.sessionId, lobby.selectedPlayerId, lobby.selectedProviderId) {
        PlaybackUrlBuilder.build(
            tmdbId = screening.contentId.toIntOrNull(),
            mediaType = screening.mediaType,
            season = screening.season ?: 1,
            episode = screening.episode ?: 1,
            playerTwo = isPlayerTwo,
            playerTwoServer = "cinesrc",
            playerOneSource = "bingeapi",
            autoplay = false
        )
    }
    var playerReady by remember { mutableStateOf(false) }
    var localPosition by remember { mutableFloatStateOf(0f) }
    var localDuration by remember { mutableFloatStateOf(0f) }
    var localStatus by remember { mutableStateOf("paused") }
    var lastPublishedAt by remember { mutableLongStateOf(0L) }
    val webViewState = remember { mutableStateOf<WebView?>(null) }
    val fullscreenClientState = remember { mutableStateOf<WatchRoomFullscreenClient?>(null) }
    var isFullscreen by remember { mutableStateOf(false) }
    val currentCanControl by rememberUpdatedState(canControl)
    val currentPlayback by rememberUpdatedState(playback)

    LaunchedEffect(playerUrl) {
        playerReady = false
        localPosition = 0f
        localDuration = 0f
        localStatus = "paused"
        lastPublishedAt = 0L
    }

    val bridge = remember(screening.sessionId, vm, appCheckToken) {
        WatchRoomPlayerBridge { event, value ->
            when (event) {
                "ready" -> playerReady = true
                "duration" -> localDuration = value.toFloat().coerceAtLeast(0f)
                "time", "seek" -> localPosition = value.toFloat().coerceAtLeast(0f)
            }
            if (!currentCanControl) return@WatchRoomPlayerBridge
            val status = when (event) {
                "play" -> "playing"
                "pause" -> "paused"
                "ended" -> "ended"
                else -> localStatus
            }
            if (event in setOf("play", "pause", "ended")) localStatus = status
            val now = System.currentTimeMillis()
            val heartbeatDue = event == "time" && status == "playing" && now - lastPublishedAt >= 4000L
            val shouldPublish = event in setOf("play", "pause", "seek", "ended") || heartbeatDue
            if (shouldPublish) {
                lastPublishedAt = now
                val eventType = when (event) { "seek" -> "seeked"; "time" -> "timeupdate"; else -> event }
                vm.publishWatchRoomPlayback(
                    eventType = eventType,
                    status = status,
                    position = localPosition.toDouble(),
                    duration = localDuration.toDouble(),
                    appCheckToken = appCheckToken
                )
            }
        }
    }

    LaunchedEffect(lobby.roomId, screening.sessionId, appCheckToken) {
        while (true) {
            vm.refreshWatchRoomPlayback(appCheckToken)
            delay(2000)
        }
    }

    LaunchedEffect(playback?.playback?.revision, playerReady, canControl, playback?.role) {
        val remote = currentPlayback?.playback ?: return@LaunchedEffect
        if (canControl || !playerReady || remote.sessionId != screening.sessionId) return@LaunchedEffect
        val clockNow = System.currentTimeMillis() + (currentPlayback?.clockOffsetMs ?: 0L)
        val expectedPosition = if (remote.status == "playing") {
            remote.position + ((clockNow - remote.updatedAt).coerceAtLeast(0L) / 1000.0)
        } else remote.position
        val web = webViewState.value ?: return@LaunchedEffect
        if (abs(expectedPosition - localPosition.toDouble()) > 2.5) {
            web.evaluateJavascript("window.VividRoomPlayer && window.VividRoomPlayer.seek(${expectedPosition.coerceIn(0.0, 86400.0)})", null)
        }
        if (remote.status == "playing") {
            web.evaluateJavascript("window.VividRoomPlayer && window.VividRoomPlayer.play()", null)
            localStatus = "playing"
        } else {
            web.evaluateJavascript("window.VividRoomPlayer && window.VividRoomPlayer.pause()", null)
            localStatus = remote.status
        }
    }

    BackHandler(enabled = isFullscreen) { fullscreenClientState.value?.exitFullscreen() }
    BackHandler(enabled = !isFullscreen, onBack = onBack)
    val activeWebView = webViewState.value
    val activeFullscreenClient = fullscreenClientState.value
    DisposableEffect(activeWebView) {
        onDispose {
            activeFullscreenClient?.exitFullscreen()
            activeWebView?.let { web ->
                (web.parent as? ViewGroup)?.removeView(web)
                web.stopLoading()
                web.destroy()
            }
            if (webViewState.value === activeWebView) webViewState.value = null
            if (fullscreenClientState.value === activeFullscreenClient) fullscreenClientState.value = null
        }
    }

    Column(
        Modifier.fillMaxSize().padding(if (isFullscreen) 0.dp else 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (!isFullscreen) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Column(Modifier.weight(1f)) {
                Text("VIVID WATCH ROOMS", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall)
                Text(screening.title, style = MaterialTheme.typography.titleLarge)
            }
            OutlinedButton(onClick = onBack) { Text("Room") }
        }
        Text(
            if (canControl) "You're controlling the shared screening. $selectedPlayerLabel."
            else "Following the host's playback clock. $selectedPlayerLabel · Small timing differences are corrected automatically.",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall
        )
        if (isHost || lobby.allowGuestPlayerSelection) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    enabled = lobby.selectedPlayerId != "player1" || lobby.selectedProviderId != "bingeapi",
                    onClick = { vm.selectWatchRoomPlayer("player1", "bingeapi", appCheckToken) }
                ) { Text("Player 1 · BingeAPI") }
                OutlinedButton(
                    enabled = !isPlayerTwo,
                    onClick = { vm.selectWatchRoomPlayer("player2", "cinesrc", appCheckToken) }
                ) { Text("Player 2 · CineSRC") }
            }
        }
        }
        if (playerUrl == null) {
            Text("This screening has an invalid catalogue link.", color = MaterialTheme.colorScheme.error)
        } else {
            key(playerUrl) {
            AndroidView(
                modifier = Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(if (isFullscreen) 0.dp else 14.dp)).background(Color.Black),
                factory = { context ->
                    val container = FrameLayout(context)
                    val webView = WebView(context).apply {
                        setBackgroundColor(AndroidColor.BLACK)
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = false
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        settings.javaScriptCanOpenWindowsAutomatically = false
                        settings.setSupportMultipleWindows(false)
                        settings.mediaPlaybackRequiresUserGesture = true
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                                if (request == null || !request.isForMainFrame) return false
                                val host = request.url.host?.lowercase()
                                return host !in setOf("vivid-cinema.pages.dev", if (isPlayerTwo) "cinesrc.st" else "bingeapi.st")
                            }
                        }
                        webChromeClient = WatchRoomFullscreenClient(container, this, bridge) { isFullscreen = it }.also { fullscreenClientState.value = it }
                    }
                    container.addView(webView, FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    ))
                    webViewState.value = webView
                    val html = """
                        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
                        <style>html,body{margin:0;width:100%;height:100%;background:#000;overflow:hidden}iframe{border:0;width:100%;height:100%;background:#000}</style></head>
                        <body><iframe id="vivid-room-player" src="$playerUrl" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>
                        <script>
                        (function(){
                          const frame=document.getElementById("vivid-room-player");
                          const providerOrigin="$providerOrigin";
                          const playerTwo=$isPlayerTwo;
                          window.VividRoomPlayer={
                            play:function(){
                              const message=playerTwo?{type:"cinesrc:command",command:"play",args:[]}:{source:"bingeapi_player_command",command:"play"};
                              frame.contentWindow.postMessage(message,providerOrigin);
                            },
                            pause:function(){
                              const message=playerTwo?{type:"cinesrc:command",command:"pause",args:[]}:{source:"bingeapi_player_command",command:"pause"};
                              frame.contentWindow.postMessage(message,providerOrigin);
                            },
                            seek:function(value){
                              const position=Math.max(0,Number(value)||0);
                              const message=playerTwo?{type:"cinesrc:command",command:"seek",args:[position]}:{source:"bingeapi_player_command",command:"seek",value:position};
                              frame.contentWindow.postMessage(message,providerOrigin);
                            }
                          };
                          window.addEventListener("message",function(event){
                            if(event.source!==frame.contentWindow||event.origin!==providerOrigin)return;
                            let payload=event.data;
                            if(typeof payload==="string"){try{payload=JSON.parse(payload);}catch(_){return;}}
                            if(!payload||typeof payload!=="object")return;
                            if(playerTwo){
                              const type=String(payload.type||"");
                              if(type==="cinesrc:ready"){document.title="vivid-room-ready";return;}
                              const names={"cinesrc:play":"play","cinesrc:pause":"pause","cinesrc:timeupdate":"time","cinesrc:ended":"ended"};
                              const name=names[type];
                              if(!name)return;
                              if(Number(payload.duration)>0)document.title="vivid-room-event|"+Date.now()+"|duration|"+String(payload.duration);
                              document.title="vivid-room-event|"+Date.now()+"|"+name+"|"+String(payload.currentTime??0);
                              return;
                            }
                            if(payload.source!=="bingeapi_player")return;
                            const name=String(payload.event||"").toLowerCase();
                            if(["play","pause","ended","time","duration","seek"].includes(name)){
                              document.title="vivid-room-event|"+Date.now()+"|"+name+"|"+String(payload.info??"");
                            }
                          });
                          frame.addEventListener("load",function(){document.title="vivid-room-ready";});
                        })();
                        </script></body></html>
                    """.trimIndent()
                    webView.loadDataWithBaseURL("https://vivid-cinema.pages.dev/", html, "text/html", "UTF-8", null)
                    container
                },
                update = {}
            )
            }
        }
        if (!isFullscreen) {
        Spacer(Modifier.height(2.dp))
        Text(
            if (playerReady) "Player connected · ${localStatus.replaceFirstChar { it.uppercase() }} · ${localPosition.toInt()}s / ${localDuration.toInt()}s"
            else "Connecting to the shared player…",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.labelSmall
        )
        }
    }
}
