package com.vividcinema.app.ui

// Full Android device-test and APK verification trigger.

import android.app.AlertDialog

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.util.Log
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
import androidx.core.view.ViewCompat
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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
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
import kotlin.math.roundToInt

private const val VIVID_ORIGIN = "https://vivid-cinema.pages.dev"
private const val DEVICE_DOWNLOAD_OWNER = "device-local"

private val NATIVE_EARLY_DOWNLOAD_GUARD = """
(function () {
  if (window.__vividNativeEarlyDownloadGuard) return;
  window.__vividNativeEarlyDownloadGuard = true;
  if (document.documentElement) document.documentElement.classList.add("vivid-android-webview", "vivid-native-app");
  window.__VIVID_NATIVE_APP__ = true;
  // Remove browser worker/cache state left by an earlier WebView build.
  // The APK bundled website must remain the source of truth for this app version.
  try {
    const sw = navigator.serviceWorker;
    if (sw) {
      const resetKey = "vivid-native-worker-reset-v1";
      const clearWorkerState = () => sw.getRegistrations()
        .then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
        .then(() => window.caches ? caches.keys() : [])
        .then(keys => Promise.all(keys.map(key => caches.delete(key))));
      if (sw.controller && !sessionStorage.getItem(resetKey)) {
        sessionStorage.setItem(resetKey, "1");
        clearWorkerState().finally(() => window.location.reload());
      } else {
        clearWorkerState();
      }
    }
  } catch (_) {}
  // Skip the first-run taste picker in this app WebView only.
  try { localStorage.setItem("vivid:onboarding:shown:v1", "1"); } catch (_) {}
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
    // Remember the guest entry choice across process death and app restarts.
    // Keep this separate from Firebase auth: guest mode is a local device session.
    val guestPreferences = remember(activity) {
        activity.getSharedPreferences("vivid_native_entry", Context.MODE_PRIVATE)
    }
    val route = remember(activity) {
        mutableStateOf(if (guestPreferences.getBoolean("guest_entered", false)) "home.html" else null)
    }
    val webViewGeneration = remember(activity) { mutableStateOf(0) }
    val rendererCrashCount = remember(activity) { mutableStateOf(0) }
    val showDownloads = remember { mutableStateOf(false) }
    val offline = remember { mutableStateOf<Triple<String, String, String>?>(null) }
    val profileId = remember { mutableStateOf(webSession.profileId ?: DEVICE_DOWNLOAD_OWNER) }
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
            Box(Modifier.fillMaxSize()) {
                WelcomeScreen(
                    catalog = catalog,
                    onSignIn = {
                        guestPreferences.edit().putBoolean("guest_entered", false).apply()
                        route.value = "login.html"
                    },
                    onCreateAccount = {
                        guestPreferences.edit().putBoolean("guest_entered", false).apply()
                        route.value = "auth.html"
                    },
                    onGuest = {
                        guestPreferences.edit().putBoolean("guest_entered", true).apply()
                        route.value = "home.html"
                    }
                )
            }
        } else {
            // Android reserves the system bars at the window level. Keep the WebView
            // at the full available content size so website fixed panels, dialogs and
            // players all share one viewport instead of receiving a second inset.
            Box(Modifier.fillMaxSize()) {
                // The native downloads and offline-player surfaces do not need a WebView.
                // Release Chromium while libtorrent/Media3 are active to reduce peak RAM
                // pressure on Android devices, then recreate it when returning to the site.
                if (!showDownloads.value && offline.value == null) {
                    key(webViewGeneration.value) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { context ->
                        var nativeInsetsScript = ""
                        val nativeAppStylesScript = runCatching {
                            val css = context.assets.open("vivid-native-app.css").bufferedReader().use { it.readText() }
                            "(function(){if(document.getElementById('vivid-native-app-stylesheet'))return;var style=document.createElement('style');style.id='vivid-native-app-stylesheet';style.textContent=${JSONObject.quote(css)};document.head.appendChild(style);})();"
                        }.getOrNull()
                        val nativeAssetLoader = WebViewAssetLoader.Builder()
                            .setDomain("vivid-cinema.pages.dev")
                            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(context))
                            .build()
                        WebView(context).apply {
                            webViewRef.value = this
                            // This WebView draws edge-to-edge behind transparent Android system bars.
                            // Chromium on Android does not reliably expose those bars through env(safe-area-*),
                            // so publish the real window insets as the CSS variables used by every Vivid surface.
                            ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
                                val safe = insets.getInsets(
                                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                                )
                                // Android reports native insets in physical pixels; WebView CSS uses CSS pixels.
                                // Convert to dp/CSS px before publishing values to avoid oversized overlays on high-density phones.
                                val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
                                val safeTopCss = (safe.top / density).roundToInt()
                                val safeRightCss = (safe.right / density).roundToInt()
                                val safeBottomCss = (safe.bottom / density).roundToInt()
                                val safeLeftCss = (safe.left / density).roundToInt()
                                nativeInsetsScript = """
                                    (function() { var s = document.documentElement.style;
                                    s.setProperty('--vivid-safe-top', '${safeTopCss}px');
                                    s.setProperty('--vivid-safe-right', '${safeRightCss}px');
                                    s.setProperty('--vivid-safe-bottom', '${safeBottomCss}px');
                                    s.setProperty('--vivid-safe-left', '${safeLeftCss}px');
                                    s.setProperty('--vivid-native-safe-top', '${safeTopCss}px');
                                    s.setProperty('--vivid-native-safe-right', '${safeRightCss}px');
                                    s.setProperty('--vivid-native-safe-bottom', '${safeBottomCss}px');
                                    s.setProperty('--vivid-native-safe-left', '${safeLeftCss}px');
                                    })();
                                """.trimIndent()
                                if (this.url?.startsWith(VIVID_ORIGIN) == true) {
                                    this.post { this.evaluateJavascript(nativeInsetsScript, null) }
                                }
                                insets
                            }
                            ViewCompat.requestApplyInsets(this)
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
                                useWideViewPort = true
                                loadWithOverviewMode = false
                                textZoom = 100
                                setSupportZoom(false)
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
                                    fun replySafely(value: String) {
                                        runCatching { replyProxy.postMessage(value) }
                                            .onFailure { Log.w("VividWebView", "Skipped a reply because its WebView document is no longer active", it) }
                                    }
                                    when (payload.optString("type")) {
                                        "session" -> {
                                            val token = payload.optString("idToken").takeIf { it.isNotBlank() }
                                            val claimedProfile = payload.optString("profileId").takeIf { it.isNotBlank() }
                                            webSession.update(token, claimedProfile)
                                            // Keep the download queue device-local even when an account profile is active.
                                            profileId.value = DEVICE_DOWNLOAD_OWNER
                                        }
                                        "openDownloads" -> {
                                            showDownloads.value = true
                                        }
                                        "listReleases" -> {
                                            val requestId = payload.optString("requestId")
                                            val contentId = payload.optString("contentId")
                                            val requestedProfile = payload.optString("profileId")
                                            val activeProfile = profileId.value ?: DEVICE_DOWNLOAD_OWNER
                                            if (requestedProfile != activeProfile) {
                                                replySafely(JSONObject().put("type", "releaseOptions").put("requestId", requestId).put("ok", false).put("message", "The download session changed. Please search again.").toString())
                                            } else {
                                                scope.launch {
                                                    val response = runCatching {
                                                        val searchResult = downloads.availableOfflineReleases(contentId, activeProfile, payload.optString("displayTitle"), payload.optBoolean("isAnime", false))
                                                        JSONObject().put("type", "releaseOptions").put("requestId", requestId).put("ok", true)
                                                            .put("message", searchResult.message ?: JSONObject.NULL)
                                                            .put("providersChecked", searchResult.providersChecked)
                                                            .put("providersSucceeded", searchResult.providersSucceeded)
                                                            .put("releases", JSONArray().apply {
                                                                searchResult.releases.forEach { option ->
                                                                    put(JSONObject().put("id", option.id).put("quality", option.quality)
                                                                        .put("sizeBytes", option.sizeBytes).put("sourceType", option.sourceType))
                                                                }
                                                            })
                                                    }.getOrElse { JSONObject().put("type", "releaseOptions").put("requestId", requestId).put("ok", false).put("message", it.message ?: "No matching torrent releases were found.") }
                                                    replySafely(response.toString())
                                                }
                                            }
                                        }
                                        "startDownload" -> {
                                            val requestId = payload.optString("requestId")
                                            val contentId = payload.optString("contentId")
                                            val releaseId = payload.optString("releaseId")
                                            val displayTitle = payload.optString("displayTitle").take(180)
                                            val activeProfile = profileId.value ?: DEVICE_DOWNLOAD_OWNER
                                            if (payload.optString("profileId") != activeProfile) {
                                                replySafely(JSONObject().put("type", "downloadStarted").put("requestId", requestId).put("ok", false).put("message", "The download session changed. Please try again.").toString())
                                            } else {
                                                scope.launch {
                                                    val response = runCatching {
                                                        val jobId = downloads.enqueueDiscoveredTorrent(contentId, activeProfile, releaseId, displayTitle)
                                                        showDownloads.value = true
                                                        JSONObject().put("type", "downloadStarted").put("requestId", requestId).put("ok", true).put("jobId", jobId)
                                                    }.getOrElse { JSONObject().put("type", "downloadStarted").put("requestId", requestId).put("ok", false).put("message", it.message ?: "The download could not be started.") }
                                                    replySafely(response.toString())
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
                                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): android.webkit.WebResourceResponse? {
                                    // Serve root-level website files from this APK commit. Missing paths such as /api/* fall through to HTTPS.
                                    return nativeAssetLoader.shouldInterceptRequest(request.url)
                                }

                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                    if (!request.isForMainFrame) return false
                                    val uri = request.url
                                    // Block unsolicited cross-origin redirect chains (including ad redirects).
                                    // Explicitly tapped external links still use the dedicated openExternal bridge.
                                    if (request.isRedirect && uri.host != "vivid-cinema.pages.dev") return true
                                    if (uri.scheme == "https" && uri.host == "vivid-cinema.pages.dev") {
                                        if (uri.path == "/my-downloads.html") {
                                            showDownloads.value = true
                                            return true
                                        }
                                        return false
                                    }
                                    if (uri.scheme == "https" || uri.scheme == "http" || uri.scheme == "mailto" || uri.scheme == "tel") {
                                        return try {
                                            activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
                                            true
                                        } catch (error: Exception) {
                                            // External download handlers vary by Android/WebView version.
                                            // A missing or rejecting handler must not crash Vivid's Activity.
                                            Log.w("VividWebView", "Could not hand external URL to Android", error)
                                            true
                                        }
                                    }
                                    return true
                                }

                                override fun onRenderProcessGone(
                            view: WebView,
                            detail: android.webkit.RenderProcessGoneDetail
                        ): Boolean {
                            // A Chromium renderer crash should not take down the native
                            // Activity. Recreate only the WebView and restore the current route.
                            Log.e("VividWebView", "Renderer exited; didCrash=${detail.didCrash()}, priority=${detail.rendererPriorityAtExit()}")
                            if (webViewRef.value === view) {
                                webViewRef.value = null
                                pendingFileSelection.value?.onReceiveValue(null)
                                pendingFileSelection.value = null
                                fullscreenExit.value?.invoke()
                                (view.parent as? ViewGroup)?.removeView(view)
                                runCatching { view.stopLoading(); view.destroy() }
                                rendererCrashCount.value += 1
                                // One automatic recreation is safe. Repeated renderer
                                // failures require an explicit retry instead of a crash loop.
                                if (rendererCrashCount.value <= 1) {
                                    webViewGeneration.value += 1
                                } else {
                                    activity.runOnUiThread {
                                        AlertDialog.Builder(activity)
                                            .setTitle("Vivid needs to reload")
                                            .setMessage("The web renderer stopped unexpectedly again. Reload Vivid to try once more.")
                                            .setCancelable(false)
                                            .setPositiveButton("Reload") { _, _ ->
                                                rendererCrashCount.value = 0
                                                webViewGeneration.value += 1
                                            }
                                            .setNegativeButton("Close", null)
                                            .show()
                                    }
                                }
                            }
                            return true
                        }

                        override fun onPageFinished(view: WebView, url: String) {
                                    super.onPageFinished(view, url)
                                    if (url.startsWith(VIVID_ORIGIN)) {
                                        if (nativeInsetsScript.isNotBlank()) view.evaluateJavascript(nativeInsetsScript, null)
                                        nativeAppStylesScript?.let { view.evaluateJavascript(it, null) }
                                        view.evaluateJavascript(NATIVE_WEB_BRIDGE_SCRIPT, null)
                                    }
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
                        // Remember the actual WebView location before releasing it so
                        // returning from Downloads restores the title/detail page, not
                        // an old hard-coded route.
                        runCatching {
                            view.url?.takeIf { it.startsWith("$VIVID_ORIGIN/") }?.let { currentUrl ->
                                route.value = currentUrl.removePrefix("$VIVID_ORIGIN/").ifBlank { "home.html" }
                            }
                        }
                        fullscreenExit.value?.invoke()
                        pendingFileSelection.value?.onReceiveValue(null)
                        pendingFileSelection.value = null
                        runCatching { WebViewCompat.removeWebMessageListener(view, "VividNative") }
                        view.stopLoading()
                        view.destroy()
                        webViewRef.value = null
                        // Releasing a WebView is a view-lifecycle event, not a user
                        // sign-out. Keep the in-memory bridge session intact when
                        // Compose recreates the renderer or swaps the native surface.
                        // Explicit sign-out is handled by the auth/session flow.
                        profileId.value = webSession.profileId ?: DEVICE_DOWNLOAD_OWNER
                    }
                )
                    }
                }

                if (showDownloads.value && profileId.value != null) {
                    Box(Modifier.fillMaxSize()) {
                        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                            NativeDownloadsScreen(
                                repository = downloads,
                                profileId = profileId.value!!,
                                onPlay = { uri, title ->
                                    offline.value = Triple(uri, title, profileId.value!!)
                                    showDownloads.value = false
                                },
                                onBack = { showDownloads.value = false }
                            )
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
  // Native styles are bundled in the APK assets and injected by WebViewClient.
  document.documentElement.classList.add("vivid-android-webview", "vivid-native-app");
  // Measure the WebView's visible viewport for all native temporary surfaces
  // and the native download picker. The shared native stylesheet consumes this value.
  var updateNativeViewport = function () {
    var layoutHeight = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0);
    var visualHeight = window.visualViewport && window.visualViewport.height
      ? window.visualViewport.height : 0;
    var height = layoutHeight || visualHeight;
    if (visualHeight > 0 && (layoutHeight === 0 || visualHeight >= layoutHeight * 0.45)) {
      height = Math.min(layoutHeight || visualHeight, visualHeight);
    }
    if (height > 0) {
      document.documentElement.style.setProperty("--vivid-native-viewport-height", Math.round(height) + "px");
    }
  };
  updateNativeViewport();
  window.addEventListener("resize", updateNativeViewport, {passive:true});
  window.addEventListener("orientationchange", updateNativeViewport, {passive:true});
  window.addEventListener("load", updateNativeViewport, {once:true});
  if (window.visualViewport) window.visualViewport.addEventListener("resize", updateNativeViewport, {passive:true});
  if (window.requestAnimationFrame) {
    window.requestAnimationFrame(updateNativeViewport);
    window.requestAnimationFrame(function () { window.requestAnimationFrame(updateNativeViewport); });
  }
  if (!document.getElementById("vivid-native-viewport-fixes")) {
    var viewportFixes = document.createElement("style");
    viewportFixes.id = "vivid-native-viewport-fixes";
    viewportFixes.textContent = [
      // The native release picker has its own DOM surface; give it a premium
      // frosted-glass treatment consistent with Vivid's web download experience.
      ".vivid-download-modal{box-sizing:border-box!important;position:fixed!important;inset:0!important;width:100vw!important;height:var(--vivid-native-viewport-height,100dvh)!important;max-height:var(--vivid-native-viewport-height,100dvh)!important;display:grid!important;place-items:center!important;overflow-y:auto!important;overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important;padding:max(16px,env(safe-area-inset-top,0px)) 16px max(16px,env(safe-area-inset-bottom,0px))!important;z-index:2147483000!important;background:rgba(3,4,12,.76)!important;-webkit-backdrop-filter:blur(28px) saturate(155%)!important;backdrop-filter:blur(28px) saturate(155%)!important;isolation:isolate!important;}",
      ".vivid-download-modal:before,.vivid-download-modal:after{content:'';position:absolute;inset:-22%;z-index:-1;pointer-events:none;}",
      ".vivid-download-modal:before{background:radial-gradient(ellipse at 18% 24%,rgba(112,70,255,.3),transparent 38%),radial-gradient(ellipse at 82% 18%,rgba(40,202,255,.2),transparent 34%),radial-gradient(ellipse at 58% 86%,rgba(238,76,205,.18),transparent 42%);filter:blur(42px);}",
      ".vivid-download-modal:after{background:linear-gradient(115deg,transparent 35%,rgba(255,255,255,.075) 49%,transparent 63%);}",
      ".vivid-download-dialog{box-sizing:border-box!important;position:relative!important;isolation:isolate!important;display:grid!important;gap:14px!important;width:min(520px,calc(100vw - 32px))!important;min-width:0!important;min-height:0!important;height:auto!important;max-height:calc(var(--vivid-native-viewport-height,100dvh) - max(16px,env(safe-area-inset-top,0px)) - max(16px,env(safe-area-inset-bottom,0px)) - 24px)!important;overflow-x:hidden!important;overflow-y:auto!important;overscroll-behavior:contain!important;-webkit-overflow-scrolling:touch!important;margin:auto!important;padding:28px 22px 22px!important;border:1px solid rgba(255,255,255,.24)!important;border-radius:28px!important;color:#f8f7ff!important;background:linear-gradient(150deg,rgba(25,22,42,.91),rgba(12,11,24,.94) 55%,rgba(18,15,34,.9))!important;-webkit-backdrop-filter:blur(44px) saturate(190%)!important;backdrop-filter:blur(44px) saturate(190%)!important;box-shadow:0 34px 110px rgba(0,0,0,.62),0 0 0 1px rgba(255,255,255,.045),inset 0 1px 0 rgba(255,255,255,.32),inset 0 -1px 0 rgba(255,255,255,.06)!important;}",
      ".vivid-download-dialog>p:first-child{margin:0!important;color:#d7b4ff!important;font:800 .66rem/1.3 system-ui,sans-serif!important;letter-spacing:.2em!important;text-transform:uppercase!important;}",
      ".vivid-download-dialog>h2{margin:0!important;color:#fff!important;font:750 clamp(1.7rem,6vw,2.35rem)/1.05 system-ui,sans-serif!important;letter-spacing:-.045em!important;}",
      ".vivid-download-dialog>.vivid-download-note{margin:0!important;color:rgba(239,235,250,.72)!important;font:500 .9rem/1.55 system-ui,sans-serif!important;overflow-wrap:anywhere!important;}",
      ".vivid-download-dialog .vivid-download-close{position:absolute!important;top:13px!important;right:13px!important;display:grid!important;place-items:center!important;width:42px!important;min-width:42px!important;height:42px!important;min-height:42px!important;padding:0!important;border:1px solid rgba(255,255,255,.34)!important;border-radius:50%!important;background:rgba(255,255,255,.14)!important;color:#fff!important;font:500 1.25rem/1 system-ui,sans-serif!important;-webkit-backdrop-filter:blur(22px) saturate(180%)!important;backdrop-filter:blur(22px) saturate(180%)!important;box-shadow:0 8px 28px rgba(0,0,0,.24),inset 0 1px 0 rgba(255,255,255,.4)!important;}",
      ".vivid-download-options{display:grid!important;gap:10px!important;margin-top:5px!important;}",
      ".vivid-download-option{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:12px!important;width:100%!important;min-width:0!important;min-height:60px!important;padding:14px 16px!important;border:1px solid rgba(255,255,255,.16)!important;border-radius:17px!important;background:linear-gradient(135deg,rgba(255,255,255,.1),rgba(255,255,255,.035) 62%,rgba(167,103,255,.07))!important;color:#fff!important;text-align:left!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.16),0 9px 28px rgba(0,0,0,.16)!important;-webkit-backdrop-filter:blur(24px) saturate(155%)!important;backdrop-filter:blur(24px) saturate(155%)!important;transition:transform .18s ease,border-color .18s ease,background .18s ease!important;}",
      ".vivid-download-option strong{color:rgba(255,255,255,.96)!important;font:750 .9rem/1.35 system-ui,sans-serif!important;}",
      ".vivid-download-option span{color:rgba(235,230,248,.66)!important;font:600 .76rem/1.35 system-ui,sans-serif!important;white-space:nowrap!important;}",
      ".vivid-download-option:active{transform:scale(.985)!important;border-color:rgba(205,158,255,.55)!important;}",
      ".vivid-download-dialog :is(button,a):focus-visible{outline:2px solid #c7ff55!important;outline-offset:3px!important;}",
      ".vivid-download-dialog .vivid-download-empty{margin:0!important;padding:12px 14px!important;border:1px solid rgba(255,255,255,.12)!important;border-radius:14px!important;background:rgba(255,255,255,.055)!important;color:rgba(242,239,250,.78)!important;font:500 .8rem/1.5 system-ui,sans-serif!important;}",
      ".vivid-download-dialog .vivid-button--primary{display:inline-flex!important;align-items:center!important;justify-content:center!important;min-height:50px!important;padding:0 22px!important;border:1px solid rgba(255,255,255,.3)!important;border-radius:999px!important;background:linear-gradient(110deg,#7138e8,#b53ee9 55%,#ed4fb9)!important;color:#fff!important;font:750 .88rem/1 system-ui,sans-serif!important;box-shadow:0 9px 32px rgba(151,55,238,.36),inset 0 1px 0 rgba(255,255,255,.45)!important;}",
      ".vivid-download-dialog .vivid-button--primary:disabled{opacity:.6!important;filter:saturate(.7)!important;cursor:wait!important;}";
      "@media(max-width:420px){.vivid-download-dialog{padding:26px 16px 17px!important;border-radius:24px!important}.vivid-download-option{padding:13px 12px!important;}}",
      "@media(prefers-reduced-motion:reduce){.vivid-download-option{transition:none!important;}}",
      "@media(prefers-reduced-transparency:reduce){.vivid-download-modal{background:#070811!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}.vivid-download-dialog{background:#171326!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}}",
    ].join("\n");
    document.head.appendChild(viewportFixes);
  }
  // Keep the website's existing safe-area and content styles intact.
  try { localStorage.setItem("vivid:onboarding:shown:v1", "1"); } catch (_) {}
  if (!window.vividDownloads) window.vividDownloads = {};
  window.vividDownloads.available = true;
  // Preserve the website's overlay DOM, CSS, and positioning. Reparenting
  // panels to the document root breaks site selectors and inherited layout.
  var pending = new Map();
  var sequence = 0;
  // Downloads are device-local; a Vivid account/profile is not required.
  var currentProfile = "device-local";
  var sessionSyncSequence = 0;
  var pendingTitleDownload = window.__vividNativePendingDownload || null;
  var send = function (payload) { window.VividNative.postMessage(JSON.stringify(payload)); };
  var notify = function (message) {
    var old = document.getElementById("vivid-native-notice");
    if (old) old.remove();
    var node = document.createElement("div");
    node.id = "vivid-native-notice";
    node.textContent = message;
    node.style.cssText = "all:initial;position:fixed;display:block;box-sizing:border-box;z-index:2147483647;left:16px;right:16px;width:auto;max-width:680px;margin-inline:auto;bottom:max(76px,calc(env(safe-area-inset-bottom,0px) + 24px));max-height:calc(var(--vivid-native-viewport-height,100dvh) - 120px);overflow-x:hidden;overflow-y:auto;padding:13px 16px;border-radius:14px;background:#171a20;color:#fff;border:1px solid #7385b5;font:500 14px/1.5 system-ui,sans-serif;white-space:normal;overflow-wrap:anywhere;word-break:normal;text-align:left;box-shadow:0 8px 30px #0008;";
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
  var createDownloadSurface = function (detail) {
    var old = document.getElementById("vivid-native-release-picker");
    if (old) old.remove();
    var overlay = document.createElement("div");
    overlay.id = "vivid-native-release-picker";
    overlay.className = "vivid-download-modal";
    var panel = document.createElement("section");
    panel.className = "vivid-download-dialog";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    var eyebrow = document.createElement("p"); eyebrow.textContent = "VIVID OFFLINE";
    var heading = document.createElement("h2"); heading.textContent = "Download";
    var title = document.createElement("p"); title.className = "vivid-download-note"; title.textContent = detail.displayTitle || "Selected title";
    var close = document.createElement("button"); close.type = "button"; close.className = "vivid-download-close"; close.setAttribute("aria-label", "Close"); close.textContent = "×";
    close.addEventListener("click", function () { overlay.remove(); });
    panel.append(eyebrow, heading, title, close);
    overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) { if (event.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
    return {overlay:overlay, panel:panel};
  };
  var picker = function (detail, options) {
    var surface = createDownloadSurface(detail);
    var list = document.createElement("div"); list.className = "vivid-download-options";
    options.forEach(function (option) {
      var button = document.createElement("button"); button.type = "button"; button.className = "vivid-download-option";
      var quality = document.createElement("strong"); quality.textContent = option.quality || "Available quality";
      var size = document.createElement("span"); size.textContent = sizeLabel(option.sizeBytes).replace(/^ · /, "");
      button.append(quality, size);
      button.addEventListener("click", function () {
        surface.overlay.remove();
        request("startDownload", {contentId:detail.contentId, releaseId:option.id, displayTitle:detail.displayTitle});
        notify("Preparing your download…");
      });
      list.appendChild(button);
    });
    surface.panel.appendChild(list);
  };
  var openDownloadSearch = function (detail, statusMessage) {
    var surface = createDownloadSurface(detail);
    var hint = document.createElement("p"); hint.className = "vivid-download-note";
    hint.textContent = "Search available releases, then choose the quality you want.";
    var search = document.createElement("button"); search.type = "button"; search.className = "vivid-button vivid-button--primary"; search.textContent = "Search download links";
    var status = document.createElement("div"); status.className = "vivid-download-empty";
    status.textContent = statusMessage || "";
    status.style.display = statusMessage ? "block" : "none";
    search.addEventListener("click", function () {
      search.disabled = true; search.textContent = "Searching…";
      status.style.display = "none";
      var requestId = request("listReleases", {contentId:detail.contentId, displayTitle:detail.searchTitle || detail.displayTitle, isAnime:detail.isAnime === true});
      pending.set(requestId, detail);
      hint.textContent = "Searching available sources. This may take a moment…";
    });
    surface.panel.append(hint, search, status);
  };
  var openPendingTitleDownload = function () {
    if (!pendingTitleDownload) return;
    var detail = pendingTitleDownload;
    pendingTitleDownload = null;
    window.__vividNativePendingDownload = null;
    // Open the search immediately; it is independent of account/profile state.
    openDownloadSearch(detail);
  };
  window.__vividNativeHandlePendingDownload = openPendingTitleDownload;
  window.__vividNativeOpenCurrentTitleDownload = function (titleInfo) {
    var params = new URLSearchParams(location.search);
    var id = titleInfo && titleInfo.id ? String(titleInfo.id) : params.get("id");
    if (!id || !/^\d+$/.test(id)) return;
    var type = titleInfo && titleInfo.media_type === "tv" ? "tv" : (params.get("type") === "tv" ? "tv" : "movie");
    var heading = document.querySelector("h1");
    var displayTitle = titleInfo && titleInfo.title
      ? String(titleInfo.title).trim()
      : (heading ? heading.textContent.trim() : document.title.replace(/\s*[·|—].*$/, ""));
    var isAnime = Boolean(titleInfo && titleInfo.isAnime === true) || params.get("anime") === "1";
    try { sessionStorage.removeItem("vivid:pending-desktop-download"); } catch (_) {}
    pendingTitleDownload = {contentId:type + ":" + id, displayTitle:displayTitle || "Vivid Cinema title", searchTitle:displayTitle || "Vivid Cinema title", isAnime:isAnime};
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
        openDownloadSearch(detail, message.message || "Search could not be completed. Check your connection and try again.");
        return;
      }
      if (!Array.isArray(message.releases) || !message.releases.length) {
        openDownloadSearch(detail, message.message || "No matching releases were returned. You can search again.");
        return;
      }
      picker(detail, message.releases);
    } else if (message.type === "downloadStarted") {
      notify(message.ok ? "Download queued. Waiting for the source to connect…" : (message.message || "The download could not be started."));
    } else if (message.type === "error") {
      notify(message.message || "This feature is unavailable right now.");
    }
  };
  var syncSession = async function (user) {
    // The website's profile gate restores the server-issued profile custom token.
    // Never publish the earlier account-only token to the native download bridge.
    if (window.vividProfileGateReady !== true) return;
    var syncId = ++sessionSyncSequence;
    try {
      if (!user || user.isAnonymous) {
        currentProfile = "device-local";
        send({type:"session", idToken:"", profileId:currentProfile});
        return;
      }
      var result = await user.getIdTokenResult();
      if (syncId !== sessionSyncSequence || window.vividProfileGateReady !== true) return;
      var claims = result.claims || {};
      var profile = typeof claims.profileId === "string" &&
        typeof claims.profileSessionId === "string" &&
        claims.profileSessionId ? claims.profileId : "";
      var token = await user.getIdToken();
      if (syncId !== sessionSyncSequence || window.vividProfileGateReady !== true) return;
      currentProfile = "device-local";
      send({type:"session", idToken:token, profileId:currentProfile});
      openPendingTitleDownload();
    } catch (error) {
      if (syncId !== sessionSyncSequence) return;
      currentProfile = "device-local";
      send({type:"session", idToken:"", profileId:currentProfile});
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
    var titleMetadata = typeof window.__vividNativeGetTitleMedia === "function"
      ? window.__vividNativeGetTitleMedia() : null;
    var isAnime = Boolean(titleMetadata && titleMetadata.isAnime === true) || params.get("anime") === "1";
    pendingTitleDownload = {contentId:type + ":" + id, displayTitle:displayTitle || "Vivid Cinema title", searchTitle:displayTitle || "Vivid Cinema title", isAnime:isAnime};
    window.__vividNativePendingDownload = pendingTitleDownload;
    openPendingTitleDownload();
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
    var download = function (contentId, displayTitle, searchTitle, isAnime) {
      var currentTitleMetadata = typeof window.__vividNativeGetTitleMedia === "function"
        ? window.__vividNativeGetTitleMedia() : null;
      var isAnimeTitle = Boolean(currentTitleMetadata && currentTitleMetadata.isAnime === true) ||
        new URLSearchParams(location.search).get("anime") === "1";
      openDownloadSearch({
        contentId:contentId,
        displayTitle:displayTitle,
        searchTitle:searchTitle || displayTitle,
        isAnime:isAnime === true || isAnimeTitle
      });
    };
    var installActions = function () {
      var params = new URLSearchParams(location.search);
      var id = params.get("id");
      var type = params.get("type") === "tv" ? "tv" : "movie";
      var titleHeading = document.querySelector("h1");
      var titleName = titleHeading ? titleHeading.textContent.trim() : document.title.replace(/\s*[·|—].*$/, "");
      var titleMetadata = typeof window.__vividNativeGetTitleMedia === "function"
        ? window.__vividNativeGetTitleMedia() : null;
      var isAnime = Boolean(titleMetadata && titleMetadata.isAnime === true) || params.get("anime") === "1";
      if (document.body.dataset.vividPage === "title" && id && /^\d+$/.test(id)) {
        var actions = document.querySelector(".vivid-title-library-actions");
        var seasonSelect = document.getElementById("season-select");
        if (seasonSelect) {
          addButton(seasonSelect.closest(".vivid-section-heading"), "↓ Download season", function () {
            download("tv:" + id + ":s" + seasonSelect.value, titleName + " · Season " + seasonSelect.value, titleName, isAnime);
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
            download("tv:" + id + ":s" + season + ":e" + number, titleName + " · S" + String(season).padStart(2,"0") + " E" + String(number).padStart(2,"0") + (heading ? " · " + heading.textContent.trim() : ""), titleName, isAnime);
          });
        });
      }
    };
    installActions();
    new MutationObserver(installActions).observe(document.body, {childList:true, subtree:true});

  Promise.all([
    import("/scripts/firebase.js"),
    import("/scripts/profiles.js"),
    import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js")
  ]).then(function (modules) {
    var auth = modules[0].auth;
    var authSdk = modules[2];
    // Wait until the website has completed restoreProfileSession and profile validation.
    // If the gate already completed before this bridge was injected, sync immediately.
    if (window.vividProfileGateReady === true) {
      syncSession(auth.currentUser);
    } else {
      window.addEventListener("vivid:profile-gate-ready", function () {
        syncSession(auth.currentUser);
      }, { once:true });
    }
    authSdk.onIdTokenChanged(auth, function (user) {
      if (window.vividProfileGateReady === true) syncSession(user);
    });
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

  }).catch(function () {
    // The website remains usable if an optional native integration cannot initialize.
  });
})();
""".trimIndent()
