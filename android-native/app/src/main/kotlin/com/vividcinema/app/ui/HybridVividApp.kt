package com.vividcinema.app.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.webkit.SafeBrowsingResponse
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeContent
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.vividcinema.app.data.auth.FirebaseAuthRepository
import com.vividcinema.app.data.auth.GoogleSignInRepository
import com.vividcinema.app.data.catalog.NativeCatalogRepository
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.download.WebSessionState
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private const val VIVID_ORIGIN = "https://vivid-cinema.pages.dev"

private val NATIVE_EARLY_DOWNLOAD_GUARD = """
(function () {
  if (window.__vividNativeEarlyDownloadGuard) return;
  window.__vividNativeEarlyDownloadGuard = true;
  // Keep the first-run taste picker disabled in this WebView's own storage,
  // without marking the user's account-wide website onboarding as completed.
  try { localStorage.setItem("vivid:onboarding:shown:v1", "1"); } catch (_) {}
  document.addEventListener("click", function (event) {
    var button = event.target && event.target.closest ? event.target.closest("#title-download") : null;
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var params = new URLSearchParams(location.search);
    var id = params.get("id");
    if (!id || !/^\d+$/.test(id)) return;
    var type = params.get("type") === "tv" ? "tv" : "movie";
    var heading = document.querySelector("h1");
    var title = heading ? heading.textContent.trim() : document.title.replace(/\s*[·|—].*$/, "");
    window.__vividNativePendingDownload = {contentId:type + ":" + id, displayTitle:title || "Vivid Cinema title", searchTitle:title || "Vivid Cinema title"};
    if (typeof window.__vividNativeHandlePendingDownload === "function") window.__vividNativeHandlePendingDownload();
  }, true);
})();
""".trimIndent()

@Composable
fun HybridVividApp(
    activity: ComponentActivity,
    catalog: NativeCatalogRepository?,
    authRepository: FirebaseAuthRepository?,
    googleWebClientId: String,
    downloads: NativeDownloadRepository,
    webSession: WebSessionState
) {
    val route = remember { mutableStateOf<String?>(null) }
    val showDownloads = remember { mutableStateOf(false) }
    val offline = remember { mutableStateOf<Triple<String, String, String>?>(null) }
    val profileId = remember { mutableStateOf(webSession.profileId) }
    val webViewRef = remember { mutableStateOf<WebView?>(null) }
    val fullscreenExit = remember { mutableStateOf<(() -> Unit)?>(null) }
    val pendingFileSelection = remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val singleFilePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        pendingFileSelection.value?.onReceiveValue(uri?.let { arrayOf(it) })
        pendingFileSelection.value = null
    }
    val multipleFilePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        pendingFileSelection.value?.onReceiveValue(uris.toTypedArray().takeIf { it.isNotEmpty() })
        pendingFileSelection.value = null
    }
    val scope = rememberCoroutineScope()
    val google = remember(activity, authRepository, googleWebClientId) {
        if (authRepository != null && googleWebClientId.isNotBlank())
            GoogleSignInRepository(activity, googleWebClientId, authRepository)
        else null
    }

    BackHandler(enabled = route.value != null) {
        when {
            fullscreenExit.value != null -> fullscreenExit.value?.invoke()
            offline.value != null -> offline.value = null
            showDownloads.value -> showDownloads.value = false
            webViewRef.value?.canGoBack() == true -> webViewRef.value?.goBack()
            else -> route.value = null
        }
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        if (route.value == null) {
            Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeContent)) {
                WelcomeScreen(
                    catalog = catalog,
                    onSignIn = { route.value = "login.html" },
                    onCreateAccount = { route.value = "auth.html" },
                    onGuest = { route.value = "home.html" }
                )
            }
        } else {
            Box(Modifier.fillMaxSize()) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { context ->
                        WebView(context).apply {
                            webViewRef.value = this
                            settings.apply {
                                javaScriptEnabled = true
                                domStorageEnabled = true
                                databaseEnabled = true
                                allowFileAccess = false
                                allowContentAccess = false
                                javaScriptCanOpenWindowsAutomatically = false
                                setSupportMultipleWindows(false)
                                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                mediaPlaybackRequiresUserGesture = true
                                safeBrowsingEnabled = true
                                cacheMode = WebSettings.LOAD_DEFAULT
                            }
                            val cookies = android.webkit.CookieManager.getInstance()
                            cookies.setAcceptCookie(true)
                            cookies.setAcceptThirdPartyCookies(this, true)

                            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
                                WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                                WebViewCompat.addDocumentStartJavaScript(this, NATIVE_EARLY_DOWNLOAD_GUARD, setOf(VIVID_ORIGIN))
                            }

                            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                                WebViewCompat.addWebMessageListener(
                                    this,
                                    "VividNative",
                                    setOf(VIVID_ORIGIN)
                                ) { view, message, sourceOrigin, isMainFrame, replyProxy ->
                                    if (!isMainFrame || sourceOrigin.scheme != "https" || sourceOrigin.host != "vivid-cinema.pages.dev") {
                                        return@addWebMessageListener
                                    }
                                    val payload = runCatching { JSONObject(message.data ?: "") }.getOrNull()
                                        ?: return@addWebMessageListener
                                    when (payload.optString("type")) {
                                        "session" -> {
                                            val token = payload.optString("idToken").takeIf { it.isNotBlank() }
                                            val claimedProfile = payload.optString("profileId").takeIf { it.isNotBlank() }
                                            webSession.update(token, claimedProfile)
                                            profileId.value = webSession.profileId
                                            if (profileId.value == null) showDownloads.value = false
                                        }
                                        "openDownloads" -> {
                                            if (webSession.profileId == null) {
                                                replyProxy.postMessage(JSONObject().put("type", "error").put("message", "Sign in and choose a Vivid profile to use Downloads.").toString())
                                            } else {
                                                showDownloads.value = true
                                            }
                                        }
                                        "listReleases" -> {
                                            val requestId = payload.optString("requestId")
                                            val contentId = payload.optString("contentId")
                                            val requestedProfile = payload.optString("profileId")
                                            val activeProfile = webSession.profileId
                                            if (activeProfile == null || requestedProfile != activeProfile) {
                                                replyProxy.postMessage(JSONObject().put("type", "releaseOptions").put("requestId", requestId).put("ok", false).put("message", "Sign in and choose a Vivid profile before downloading.").toString())
                                            } else {
                                                scope.launch {
                                                    val response = runCatching {
                                                        val options = downloads.availableOfflineReleases(contentId, activeProfile, payload.optString("displayTitle"))
                                                        JSONObject().put("type", "releaseOptions").put("requestId", requestId).put("ok", true).put("releases", JSONArray().apply {
                                                            options.forEach { option ->
                                                                put(JSONObject().put("id", option.id).put("quality", option.quality)
                                                                    .put("sizeBytes", option.sizeBytes).put("sourceType", option.sourceType))
                                                            }
                                                        })
                                                    }.getOrElse { JSONObject().put("type", "releaseOptions").put("requestId", requestId).put("ok", false).put("message", it.message ?: "No matching torrent releases were found.") }
                                                    replyProxy.postMessage(response.toString())
                                                }
                                            }
                                        }
                                        "startDownload" -> {
                                            val requestId = payload.optString("requestId")
                                            val contentId = payload.optString("contentId")
                                            val releaseId = payload.optString("releaseId")
                                            val displayTitle = payload.optString("displayTitle").take(180)
                                            val activeProfile = webSession.profileId
                                            if (activeProfile == null || payload.optString("profileId") != activeProfile) {
                                                replyProxy.postMessage(JSONObject().put("type", "downloadStarted").put("requestId", requestId).put("ok", false).put("message", "Your Vivid profile session has changed. Refresh the page and try again.").toString())
                                            } else {
                                                scope.launch {
                                                    val response = runCatching {
                                                        val jobId = downloads.enqueueDiscoveredTorrent(contentId, activeProfile, releaseId, displayTitle)
                                                        showDownloads.value = true
                                                        JSONObject().put("type", "downloadStarted").put("requestId", requestId).put("ok", true).put("jobId", jobId)
                                                    }.getOrElse { JSONObject().put("type", "downloadStarted").put("requestId", requestId).put("ok", false).put("message", it.message ?: "The download could not be started.") }
                                                    replyProxy.postMessage(response.toString())
                                                }
                                            }
                                        }
                                        "googleSignIn" -> {
                                            scope.launch {
                                                val result = runCatching {
                                                    google?.requestGoogleIdToken()
                                                        ?: error("Google sign-in is not configured for this app.")
                                                }
                                                val script = if (result.isSuccess) {
                                                    "window.dispatchEvent(new CustomEvent('vivid:native-google-token',{detail:{idToken:" +
                                                        JSONObject.quote(result.getOrThrow()) + "}}));"
                                                } else {
                                                    "window.dispatchEvent(new CustomEvent('vivid:native-google-error',{detail:{message:" +
                                                        JSONObject.quote(result.exceptionOrNull()?.message ?: "Google sign-in could not be completed.") + "}}));"
                                                }
                                                view.evaluateJavascript(script, null)
                                            }
                                        }
                                        "openExternal" -> {
                                            val target = payload.optString("url")
                                            runCatching {
                                                val uri = Uri.parse(target)
                                                if (uri.scheme in setOf("https", "http")) activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
                                            }
                                        }
                                    }
                                }
                            }

                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                    if (!request.isForMainFrame) return false
                                    val uri = request.url
                                    // Block unsolicited cross-origin redirect chains (including ad redirects).
                                    // Explicitly tapped external links still use the dedicated openExternal bridge.
                                    if (request.isRedirect && uri.host != "vivid-cinema.pages.dev") return true
                                    if (uri.scheme == "https" && uri.host == "vivid-cinema.pages.dev") {
                                        if (uri.path == "/my-downloads.html" && webSession.profileId != null) {
                                            showDownloads.value = true
                                            return true
                                        }
                                        return false
                                    }
                                    if (uri.scheme == "https" || uri.scheme == "http" || uri.scheme == "mailto" || uri.scheme == "tel") {
                                        return try {
                                            activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
                                            true
                                        } catch (_: ActivityNotFoundException) { true }
                                    }
                                    return true
                                }

                                override fun onPageFinished(view: WebView, url: String) {
                                    super.onPageFinished(view, url)
                                    if (url.startsWith(VIVID_ORIGIN)) view.evaluateJavascript(NATIVE_WEB_BRIDGE_SCRIPT, null)
                                }

                                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: android.net.http.SslError) {
                                    handler.cancel()
                                }

                                override fun onSafeBrowsingHit(
                                    view: WebView,
                                    request: WebResourceRequest,
                                    threatType: Int,
                                    callback: SafeBrowsingResponse
                                ) {
                                    callback.backToSafety(true)
                                }
                            }

                            webChromeClient = object : WebChromeClient() {
                                private var customView: View? = null
                                private var customViewCallback: CustomViewCallback? = null

                                override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                                    if (customView != null) {
                                        callback.onCustomViewHidden()
                                        return
                                    }
                                    customView = view
                                    customViewCallback = callback
                                    fullscreenExit.value = { onHideCustomView() }
                                    WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
                                        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                                        hide(WindowInsetsCompat.Type.systemBars())
                                    }
                                    (activity.window.decorView as? FrameLayout)?.addView(
                                        view,
                                        FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                                    )
                                    this@apply.visibility = View.GONE
                                }

                                override fun onHideCustomView() {
                                    val current = customView ?: return
                                    (activity.window.decorView as? FrameLayout)?.removeView(current)
                                    customView = null
                                    fullscreenExit.value = null
                                    WindowCompat.getInsetsController(activity.window, activity.window.decorView)
                                        .show(WindowInsetsCompat.Type.systemBars())
                                    this@apply.visibility = View.VISIBLE
                                    customViewCallback?.onCustomViewHidden()
                                    customViewCallback = null
                                }

                                override fun onShowFileChooser(
                                    webView: WebView?,
                                    filePathCallback: ValueCallback<Array<Uri>>,
                                    fileChooserParams: WebChromeClient.FileChooserParams
                                ): Boolean {
                                    pendingFileSelection.value?.onReceiveValue(null)
                                    pendingFileSelection.value = filePathCallback
                                    val acceptedTypes = fileChooserParams.acceptTypes
                                        .flatMap { it.split(",") }
                                        .map { it.trim() }
                                        .filter { it.isNotEmpty() }
                                        .distinct()
                                        .toTypedArray()
                                        .ifEmpty { arrayOf("*/*") }
                                    return runCatching {
                                        if (fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
                                            multipleFilePicker.launch(acceptedTypes)
                                        } else {
                                            singleFilePicker.launch(acceptedTypes)
                                        }
                                        true
                                    }.getOrElse {
                                        pendingFileSelection.value?.onReceiveValue(null)
                                        pendingFileSelection.value = null
                                        false
                                    }
                                }

                                override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean = false
                                override fun onPermissionRequest(request: PermissionRequest) { request.deny() }
                            }
                            loadUrl(VIVID_ORIGIN + "/" + route.value)
                        }
                    },
                    update = { view ->
                        webViewRef.value = view
                        val target = VIVID_ORIGIN + "/" + route.value
                        if (view.url != target && view.tag != target) {
                            view.tag = target
                            view.loadUrl(target)
                        }
                    },
                    onRelease = { view ->
                        fullscreenExit.value?.invoke()
                        pendingFileSelection.value?.onReceiveValue(null)
                        pendingFileSelection.value = null
                        runCatching { WebViewCompat.removeWebMessageListener(view, "VividNative") }
                        view.stopLoading()
                        view.destroy()
                        webViewRef.value = null
                        webSession.clear()
                        profileId.value = null
                    }
                )

                if (showDownloads.value && profileId.value != null) {
                    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeContent)) {
                        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                            NativeDownloadsScreen(downloads, profileId.value!!) { uri, title ->
                                offline.value = Triple(uri, title, profileId.value!!)
                                showDownloads.value = false
                            }
                        }
                    }
                }
                offline.value?.let { media ->
                    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                        NativeOfflinePlayerScreen(media.first, media.second, media.third) {
                            offline.value = null
                            showDownloads.value = true
                        }
                    }
                }
            }
        }
    }
}

private val NATIVE_WEB_BRIDGE_SCRIPT = """
(function () {
  if (window.__vividNativeBridgeInjected || !window.VividNative || typeof window.VividNative.postMessage !== "function") return;
  window.__vividNativeBridgeInjected = true;
  // Mark the live website as running inside the native Android shell and load
  // the native-only responsive panel/navigation polish from the same site origin.
  document.documentElement.classList.add("vivid-native-app");
  // Also set the app-local flag after navigation as a fallback for older WebViews.
  try { localStorage.setItem("vivid:onboarding:shown:v1", "1"); } catch (_) {}
  if (!document.querySelector('link[data-vivid-android-native-styles]')) {
    var nativeStyles = document.createElement("link");
    nativeStyles.rel = "stylesheet";
    nativeStyles.href = "/styles/vivid-native-app.css?v=android-native-1";
    nativeStyles.dataset.vividAndroidNativeStyles = "true";
    document.head.appendChild(nativeStyles);
  }
  if (!window.vividDownloads) window.vividDownloads = {};
  window.vividDownloads.available = true;
  // Keep Android page panels inside the visible WebView viewport and suppress
  // the first-entry taste picker only in the native app.
  // WebView pages can have transformed/glass ancestors that turn fixed panels
  // into page-positioned cards. Portal every transient panel to <html>, outside
  // the scrolling page, and pin its geometry explicitly for Android.
  var portalNativeOverlays = function () {
    var root = document.documentElement;
    ["release-alert-popover", "vivid-more-menu", "vivid-search-dialog", "trailer-modal",
     "vivid-native-release-picker"].forEach(function (id) {
      var panel = document.getElementById(id);
      if (!panel) return;
      if (panel.parentElement !== root) root.appendChild(panel);
      // The portal is outside <body>, so restore the site's inherited type and
      // text colour explicitly instead of falling back to browser defaults.
      panel.style.setProperty("font-family", "var(--vivid-font-sans, system-ui, sans-serif)", "important");
      panel.style.setProperty("color", "var(--vivid-text, #f4f2ed)", "important");
      if (id === "release-alert-popover") {
        panel.style.setProperty("position", "fixed", "important");
        panel.style.setProperty("left", "12px", "important");
        panel.style.setProperty("right", "12px", "important");
        panel.style.setProperty("top", "auto", "important");
        panel.style.setProperty("bottom", "calc(88px + env(safe-area-inset-bottom, 0px))", "important");
        panel.style.setProperty("width", "auto", "important");
        panel.style.setProperty("max-width", "none", "important");
        panel.style.setProperty("max-height", "calc(100dvh - 112px - env(safe-area-inset-top, 0px))", "important");
        panel.style.setProperty("overflow", "auto", "important");
        panel.style.setProperty("z-index", "2147483001", "important");
      } else if (id === "vivid-more-menu") {
        panel.style.setProperty("position", "fixed", "important");
        panel.style.setProperty("left", "auto", "important");
        panel.style.setProperty("right", "12px", "important");
        panel.style.setProperty("bottom", "calc(88px + env(safe-area-inset-bottom, 0px))", "important");
        panel.style.setProperty("top", "auto", "important");
        panel.style.setProperty("width", "min(500px, calc(100vw - 24px))", "important");
        panel.style.setProperty("display", "grid", "important");
        panel.style.setProperty("grid-template-columns", "minmax(0, 1fr)", "important");
        panel.style.setProperty("max-height", "calc(100dvh - 120px - env(safe-area-inset-top, 0px))", "important");
        panel.style.setProperty("overflow", "auto", "important");
        panel.style.setProperty("z-index", "2147483002", "important");
      } else {
        panel.style.setProperty("position", "fixed", "important");
        panel.style.setProperty("inset", "0", "important");
        panel.style.setProperty("width", "100vw", "important");
        panel.style.setProperty("height", "100dvh", "important");
        panel.style.setProperty("max-height", "100dvh", "important");
        panel.style.setProperty("z-index", "2147483005", "important");
      }
    });
  };
  portalNativeOverlays();
  new MutationObserver(portalNativeOverlays).observe(document.documentElement, {childList:true, subtree:true});
  if (!document.getElementById("vivid-android-panel-fixes")) {
    var nativePanelFixes = document.createElement("style");
    nativePanelFixes.id = "vivid-android-panel-fixes";
    nativePanelFixes.textContent = ".vivid-native-app .vivid-release-popover{position:fixed!important;z-index:2147483001!important;left:12px!important;right:12px!important;top:max(12px,env(safe-area-inset-top,0px))!important;bottom:calc(82px + env(safe-area-inset-bottom,0px))!important;width:auto!important;max-width:none!important;max-height:calc(100dvh - 112px - env(safe-area-inset-top,0px))!important;box-sizing:border-box!important;overflow:auto!important;overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important}.vivid-native-app .vivid-native-more-menu{position:fixed!important;z-index:2147483002!important;max-height:calc(100dvh - 112px - env(safe-area-inset-top,0px))!important;box-sizing:border-box!important;overflow:auto!important;overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important}.vivid-native-app .vivid-onboarding-modal{display:none!important;visibility:hidden!important;pointer-events:none!important}.vivid-native-app body.vivid-onboarding-active{overflow:auto!important}.vivid-native-app body.vivid-onboarding-active>*:not(.vivid-onboarding-modal){visibility:visible!important}.vivid-native-app #vivid-native-release-picker{position:fixed!important;inset:0!important;z-index:2147483646!important;width:100vw!important;height:100dvh!important;min-height:100vh!important;max-height:100dvh!important;box-sizing:border-box!important;overflow-y:auto!important;overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important}.vivid-native-app #vivid-native-release-picker>section{width:min(100%,420px)!important;max-width:420px!important;max-height:calc(100dvh - 36px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))!important;box-sizing:border-box!important;overflow-y:auto!important;overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important}.vivid-native-app .vivid-search-dialog,.vivid-native-app .vivid-trailer-modal{position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;max-height:100dvh!important;box-sizing:border-box!important;z-index:2147483005!important;overflow:auto!important}.vivid-native-app .vivid-search-window,.vivid-native-app .vivid-trailer-dialog{max-height:calc(100dvh - 24px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))!important;box-sizing:border-box!important;overflow:auto!important}.vivid-native-app dialog[open]{position:fixed!important;inset:12px!important;max-width:calc(100vw - 24px)!important;max-height:calc(100dvh - 24px)!important;box-sizing:border-box!important;overflow:auto!important;z-index:2147483005!important}";
    document.head.appendChild(nativePanelFixes);
  }
  var pending = new Map();
  var sequence = 0;
  var currentProfile = null;
  var pendingTitleDownload = window.__vividNativePendingDownload || null;
  var send = function (payload) { window.VividNative.postMessage(JSON.stringify(payload)); };
  var notify = function (message) {
    var old = document.getElementById("vivid-native-notice");
    if (old) old.remove();
    var node = document.createElement("div");
    node.id = "vivid-native-notice";
    node.textContent = message;
    node.style.cssText = "position:fixed;z-index:2147483647;left:16px;right:16px;bottom:76px;padding:13px 16px;border-radius:14px;background:#171a20;color:#fff;border:1px solid #c7ff55;font:500 14px system-ui;box-shadow:0 8px 30px #0008";
    document.documentElement.appendChild(node);
    window.setTimeout(function () { node.remove(); }, 4200);
  };
  var request = function (type, detail) {
    var requestId = "native-" + (++sequence);
    send(Object.assign({type:type, requestId:requestId, profileId:currentProfile}, detail));
    return requestId;
  };
  var sizeLabel = function (bytes) {
    var value = Number(bytes || 0);
    if (!value) return "";
    var units = ["B", "KB", "MB", "GB", "TB"], index = 0;
    while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
    return " · " + value.toFixed(1) + " " + units[index];
  };
  var picker = function (detail, options) {
    var old = document.getElementById("vivid-native-release-picker");
    if (old) old.remove();
    var overlay = document.createElement("div");
    overlay.id = "vivid-native-release-picker";
    overlay.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(3,5,9,.76);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);display:flex;align-items:center;justify-content:center;padding:18px";
    var panel = document.createElement("section");
    panel.style.cssText = "width:min(100%,420px);max-height:calc(100dvh - 48px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;border-radius:24px;background:linear-gradient(155deg,#20242b,#111318 62%);color:#fff;padding:22px;font:14px system-ui;border:1px solid rgba(199,255,85,.28);box-shadow:0 24px 80px #000b";
    var heading = document.createElement("h2");
    heading.textContent = "Download quality";
    heading.style.cssText = "font-size:22px;margin:0 0 7px;font-weight:750";
    var subtitle = document.createElement("p");
    subtitle.textContent = detail.displayTitle;
    subtitle.style.cssText = "color:#aeb4bf;margin:0 0 18px";
    panel.append(heading, subtitle);
    options.forEach(function (option) {
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = option.quality + sizeLabel(option.sizeBytes);
      button.style.cssText = "display:block;width:100%;text-align:left;padding:15px;margin:9px 0;border:1px solid #3c444c;border-radius:15px;background:linear-gradient(110deg,#252b32,#1a1e24);color:#fff;font:650 15px system-ui";
      button.addEventListener("click", function () {
        overlay.remove();
        request("startDownload", {contentId:detail.contentId, releaseId:option.id, displayTitle:detail.displayTitle});
        notify("Preparing your download…");
      });
      panel.appendChild(button);
    });
    var close = document.createElement("button");
    close.textContent = "Cancel";
    close.style.cssText = "display:block;width:100%;padding:12px;margin-top:10px;border:0;background:transparent;color:#ccc;font:600 14px system-ui";
    close.addEventListener("click", function () { overlay.remove(); });
    panel.appendChild(close);
    overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) { if (event.target === overlay) overlay.remove(); });
    document.documentElement.appendChild(overlay);
  };
  var openDownloadSearch = function (detail) {
    var old = document.getElementById("vivid-native-release-picker");
    if (old) old.remove();
    var overlay = document.createElement("div");
    overlay.id = "vivid-native-release-picker";
    overlay.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(3,5,9,.76);backdrop-filter:blur(12px);display:flex;align-items:center;justify-content:center;padding:18px";
    var panel = document.createElement("section");
    panel.style.cssText = "width:min(100%,420px);max-height:calc(100dvh - 48px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;border-radius:24px;background:linear-gradient(155deg,#20242b,#111318);color:#fff;padding:22px;border:1px solid rgba(199,255,85,.3);box-shadow:0 24px 80px #000b;font:14px system-ui";
    var eyebrow = document.createElement("div"); eyebrow.textContent = "VIVID OFFLINE"; eyebrow.style.cssText = "font-size:10px;letter-spacing:2px;font-weight:800;color:#c7ff55;margin-bottom:10px";
    var heading = document.createElement("h2"); heading.textContent = "Download"; heading.style.cssText = "font-size:22px;margin:0 0 7px";
    var title = document.createElement("p"); title.textContent = detail.displayTitle; title.style.cssText = "color:#aeb4bf;margin:0 0 14px";
    var hint = document.createElement("p"); hint.textContent = "Search for available links, then choose the quality you want."; hint.style.cssText = "color:#c5cad2;line-height:1.5;margin:0 0 20px";
    var search = document.createElement("button"); search.type = "button"; search.textContent = "Search available links"; search.style.cssText = "width:100%;padding:14px;border:0;border-radius:15px;background:#c7ff55;color:#111318;font:750 15px system-ui";
    search.addEventListener("click", function () {
      if (!currentProfile) {
        hint.textContent = "Sign in and choose a Vivid profile first. Your download options will appear here once your profile is ready.";
        return;
      }
      search.disabled = true; search.textContent = "Searching…"; search.style.opacity = ".7";
      var requestId = request("listReleases", {contentId:detail.contentId, displayTitle:detail.searchTitle || detail.displayTitle});
      pending.set(requestId, detail);
      hint.textContent = "Searching available qualities. This may take a moment…";
    });
    var close = document.createElement("button"); close.type = "button"; close.textContent = "Close"; close.style.cssText = "width:100%;padding:12px;margin-top:7px;border:0;background:transparent;color:#aeb4bf;font:600 14px system-ui"; close.addEventListener("click", function () { overlay.remove(); });
    panel.append(eyebrow, heading, title, hint, search, close); overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) { if (event.target === overlay) overlay.remove(); });
    document.documentElement.appendChild(overlay);
  };
  var openPendingTitleDownload = function () {
    if (!pendingTitleDownload) return;
    var detail = pendingTitleDownload;
    pendingTitleDownload = null;
    window.__vividNativePendingDownload = null;
    // Always show a visible download panel. If the profile is not ready yet,
    // the panel explains what is needed instead of silently doing nothing.
    openDownloadSearch(detail);
  };
  window.__vividNativeHandlePendingDownload = openPendingTitleDownload;
  window.__vividNativeOpenCurrentTitleDownload = function () {
    var params = new URLSearchParams(location.search);
    var id = params.get("id");
    if (!id || !/^\d+$/.test(id)) return;
    var type = params.get("type") === "tv" ? "tv" : "movie";
    var heading = document.querySelector("h1");
    var displayTitle = heading ? heading.textContent.trim() : document.title.replace(/\s*[·|—].*$/, "");
    try { sessionStorage.removeItem("vivid:pending-desktop-download"); } catch (_) {}
    pendingTitleDownload = {contentId:type + ":" + id, displayTitle:displayTitle || "Vivid Cinema title", searchTitle:displayTitle || "Vivid Cinema title"};
    window.__vividNativePendingDownload = pendingTitleDownload;
    openPendingTitleDownload();
  };
  openPendingTitleDownload();

  window.VividNative.onmessage = function (event) {
    var message = event.data || {};
    if (typeof message === "string") {
      try { message = JSON.parse(message); } catch (_) { return; }
    }
    if (message.type === "releaseOptions") {
      var detail = pending.get(message.requestId);
      pending.delete(message.requestId);
      if (!detail) return;
      if (!message.ok) {
        openDownloadSearch(detail);
        notify(message.message || "Search could not be completed. Try again.");
        return;
      }
      if (!Array.isArray(message.releases) || !message.releases.length) {
        openDownloadSearch(detail);
        notify("No matching releases were found. You can search again.");
        return;
      }
      picker(detail, message.releases);
    } else if (message.type === "downloadStarted") {
      notify(message.ok ? "Added to My Downloads." : (message.message || "The download could not be started."));
    } else if (message.type === "error") {
      notify(message.message || "This feature is unavailable right now.");
    }
  };
  var syncSession = async function (user) {
    try {
      if (!user || user.isAnonymous) {
        currentProfile = null;
        send({type:"session", idToken:"", profileId:""});
        if (pendingTitleDownload) {
          pendingTitleDownload = null;
          window.__vividNativePendingDownload = null;
          notify("Sign in and choose a Vivid profile to download.");
        }
        return;
      }
      var result = await user.getIdTokenResult();
      var claims = result.claims || {};
      var profile = typeof claims.profileId === "string" && typeof claims.profileSessionId === "string" ? claims.profileId : "";
      var token = await user.getIdToken();
      currentProfile = profile || null;
      send({type:"session", idToken:token, profileId:profile});
      openPendingTitleDownload();
    } catch (error) {
      currentProfile = null;
      send({type:"session", idToken:"", profileId:""});
      if (pendingTitleDownload) notify("Your Vivid profile could not be verified. Please try again.");
    }
  };
  // Register the main title download handler immediately. Do not wait for
  // Firebase module imports: otherwise an early tap falls through to the
  // website's browser fallback and opens an empty Downloads manager.
  document.addEventListener("click", function (event) {
    var titleDownload = event.target.closest && event.target.closest("#title-download");
    if (!titleDownload) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var params = new URLSearchParams(location.search);
    var id = params.get("id");
    if (!id || !/^\d+$/.test(id)) { notify("This title could not be identified for download."); return; }
    var type = params.get("type") === "tv" ? "tv" : "movie";
    var heading = document.querySelector("h1");
    var displayTitle = heading ? heading.textContent.trim() : document.title.replace(/\s*[·|—].*$/, "");
    pendingTitleDownload = {contentId:type + ":" + id, displayTitle:displayTitle || "Vivid Cinema title", searchTitle:displayTitle || "Vivid Cinema title"};
    window.__vividNativePendingDownload = pendingTitleDownload;
    openPendingTitleDownload();
  }, true);

  Promise.all([
    import("/scripts/firebase.js"),
    import("/scripts/profiles.js"),
    import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js")
  ]).then(function (modules) {
    var auth = modules[0].auth;
    var authSdk = modules[2];
    auth.authStateReady().then(function () { syncSession(auth.currentUser); });
    authSdk.onIdTokenChanged(auth, syncSession);
    window.addEventListener("vivid:native-google-token", async function (event) {
      try {
        var credential = authSdk.GoogleAuthProvider.credential(event.detail.idToken);
        await authSdk.signInWithCredential(auth, credential);
      } catch (error) {
        notify(error && error.message ? error.message : "Google sign-in could not be completed.");
      }
    });
    window.addEventListener("vivid:native-google-error", function (event) {
      notify(event.detail && event.detail.message ? event.detail.message : "Google sign-in could not be completed.");
    });
    document.addEventListener("click", function (event) {
      var googleButton = event.target.closest && event.target.closest("[data-google-auth]");
      if (googleButton) {
        event.preventDefault();
        event.stopImmediatePropagation();
        send({type:"googleSignIn"});
        return;
      }
      var external = event.target.closest && event.target.closest("a[target='_blank'][href]");
      if (external) {
        var target;
        try { target = new URL(external.href, location.href); } catch (_) { return; }
        if (target.origin !== location.origin && ["https:", "http:"].includes(target.protocol)) {
          event.preventDefault();
          send({type:"openExternal", url:target.href});
        }
      }
    }, true);
    var addButton = function (parent, label, action) {
      if (!parent || parent.querySelector("[data-vivid-native-action]")) return;
      var button = document.createElement("button");
      button.type = "button";
      button.dataset.vividNativeAction = "true";
      button.className = "vivid-button vivid-button--secondary";
      button.textContent = label;
      button.addEventListener("click", action);
      parent.appendChild(button);
    };
    var download = function (contentId, displayTitle, searchTitle) {
      openDownloadSearch({contentId:contentId, displayTitle:displayTitle, searchTitle:searchTitle || displayTitle});
    };
    // Expose the native Downloads destination in the More panel as well as
    // the floating shortcut, and route it through the native overlay.
    var installNativeDownloadsLink = function () {
      var menu = document.getElementById("vivid-more-menu");
      if (!menu || menu.querySelector("[data-vivid-native-downloads-link]")) return;
      var link = document.createElement("a");
      link.href = "my-downloads.html";
      link.dataset.vividNativeDownloadsLink = "true";
      link.setAttribute("role", "menuitem");
      link.innerHTML = '<i class="bi bi-cloud-download" aria-hidden="true"></i><span>My Downloads</span>';
      menu.appendChild(link);
    };
    installNativeDownloadsLink();
    new MutationObserver(installNativeDownloadsLink).observe(document.body, {childList:true, subtree:true});
    var installActions = function () {
      var params = new URLSearchParams(location.search);
      var id = params.get("id");
      var type = params.get("type") === "tv" ? "tv" : "movie";
      var titleHeading = document.querySelector("h1");
      var titleName = titleHeading ? titleHeading.textContent.trim() : document.title.replace(/\s*[·|—].*$/, "");
      if (document.body.dataset.vividPage === "title" && id && /^\d+$/.test(id)) {
        var actions = document.querySelector(".vivid-title-library-actions");
        var seasonSelect = document.getElementById("season-select");
        if (seasonSelect) {
          addButton(seasonSelect.closest(".vivid-section-heading"), "↓ Download season", function () {
            download("tv:" + id + ":s" + seasonSelect.value, titleName + " · Season " + seasonSelect.value, titleName);
          });
        }
        document.querySelectorAll(".vivid-episode").forEach(function (episode) {
          var copy = episode.querySelector(".vivid-episode-copy");
          var label = episode.querySelector("strong");
          var heading = episode.querySelector("h3");
          var match = (label ? label.textContent : "").match(/Episode\s+(\d+)/i);
          if (!match || !seasonSelect) return;
          var number = Number(match[1]), season = Number(seasonSelect.value);
          addButton(copy, "↓ Download episode", function () {
            download("tv:" + id + ":s" + season + ":e" + number, titleName + " · S" + String(season).padStart(2,"0") + " E" + String(number).padStart(2,"0") + (heading ? " · " + heading.textContent.trim() : ""), titleName);
          });
        });
      }
    };
    var downloadsButton = document.createElement("button");
    downloadsButton.type = "button";
    downloadsButton.id = "vivid-native-downloads";
    downloadsButton.textContent = "↓ Downloads";
    downloadsButton.style.cssText = "position:fixed;right:16px;bottom:18px;z-index:2147483000;border:1px solid #c7ff55;border-radius:999px;padding:12px 17px;background:#111318;color:#fff;font:700 13px system-ui;box-shadow:0 6px 24px #0008";
    downloadsButton.addEventListener("click", function () { send({type:"openDownloads"}); });
    if (!document.getElementById(downloadsButton.id)) document.documentElement.appendChild(downloadsButton);
    installActions();
    new MutationObserver(installActions).observe(document.body, {childList:true, subtree:true});
  }).catch(function () {
    // The website remains usable if an optional native integration cannot initialize.
  });
})();
""".trimIndent()
