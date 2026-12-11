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
  if (window.__vividAndroidDownloadsPaused) return;
  window.__vividAndroidDownloadsPaused = true;
  function notice() {
    var existing = document.getElementById("vivid-android-download-paused");
    if (!existing) {
      existing = document.createElement("div");
      existing.id = "vivid-android-download-paused";
      existing.setAttribute("role", "status");
      existing.style.cssText = "position:fixed;left:16px;right:16px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:2147483647;background:#171b24;color:#fff;border:1px solid #394354;border-radius:14px;padding:14px 16px;font:600 14px/1.45 system-ui;box-shadow:0 12px 36px #0008";
      document.body.appendChild(existing);
    }
    existing.textContent = "Android downloads are temporarily paused while Vivid replaces the old download engine. Your existing offline files are not deleted.";
    existing.style.display = "block";
    clearTimeout(existing.__vividTimer);
    existing.__vividTimer = setTimeout(function(){ existing.style.display = "none"; }, 4200);
  }
  document.addEventListener("click", function (event) {
    var target = event.target && event.target.closest ? event.target.closest("button,a,[role=button],[data-download],[data-action]") : null;
    if (!target) return;
    var label = (target.textContent || "").trim().toLowerCase();
    var isDownload = target.matches("#title-download,[data-download],[data-action='download'],.download-button,.download-btn") || label.indexOf("download") === 0;
    if (!isDownload) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    notice();
  }, true);
})();
""".trimIndent()
