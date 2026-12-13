package com.vividcinema.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.graphics.Color
import android.os.Build
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.content.ContextCompat
import java.io.FileNotFoundException
import java.io.ByteArrayInputStream
import java.util.Locale
import com.vividcinema.app.download.VividDownloadBridge
import com.vividcinema.app.download.VividDownloadStore
import com.vividcinema.app.download.VividTorrentDownloadEngine

/**
 * Runs the real Vivid Cinema website source bundled from the repository root.
 *
 * Requests for the website origin are served from app assets first. Missing
 * files fall through to the live origin so Pages Functions and other server
 * endpoints continue to work with the production website origin and Firebase
 * authorized-domain configuration.
 */
class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private var pendingAudioPermission: PermissionRequest? = null
    private val welcomePreferences by lazy { getSharedPreferences(WELCOME_PREFS, MODE_PRIVATE) }
    // Updated only from WebView's UI-thread navigation callbacks. The JavaScript
    // bridge reads this snapshot and never touches WebView from JavaBridge.
    @Volatile private var trustedVividPage = false

    private fun updateTrustedPage(url: String?) {
        val uri = runCatching { Uri.parse(url) }.getOrNull()
        trustedVividPage = uri?.let {
            it.scheme.equals("https", true) &&
                it.host?.lowercase(Locale.ROOT) in WEBSITE_HOSTS
        } == true
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep Android edge-to-edge system bars. Insets are applied to a parent
        // container (not WebView itself) so fixed website navigation is laid out
        // inside the safe content bounds instead of underneath Android system UI.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.rgb(5, 6, 8)
        window.navigationBarColor = Color.rgb(5, 6, 8)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }

        webView = WebView(this).apply {
            setBackgroundColor(android.graphics.Color.rgb(5, 6, 8))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            settings.apply {
                userAgentString = "$userAgentString VividCinemaAndroid"
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                loadsImagesAutomatically = true
                // Prevent ad popunders from opening secondary browser windows.
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(true)
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                allowFileAccessFromFileURLs = false
                allowUniversalAccessFromFileURLs = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
                safeBrowsingEnabled = true
            }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = VividWebsiteClient()
            webChromeClient = VividChromeClient()
            addJavascriptInterface(VividDownloadBridge(this@MainActivity) { trustedVividPage }, "VividNativeDownloads")
        }

        val content = FrameLayout(this).apply {
            setBackgroundColor(Color.rgb(5, 6, 8))
            clipToPadding = true
            addView(
                webView,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
        }
        setContentView(content)
        val welcomeComplete = welcomePreferences.getBoolean(WELCOME_COMPLETED, false)
        webView.visibility = if (welcomeComplete) View.VISIBLE else View.GONE
        if (!welcomeComplete) {
            val welcome = VividWelcomeView(
                context = this,
                onSignIn = { finishWelcome(content, "$SITE_ORIGIN/login.html") },
                onCreateAccount = { finishWelcome(content, "$SITE_ORIGIN/auth.html") },
                onGuest = { finishWelcome(content, "$SITE_ORIGIN/home.html") }
            )
            content.addView(
                welcome,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
        }
        // Media3's DownloadManager is created on the main thread before any
        // JavaScript bridge call can read, pause, resume or remove a job.
        VividDownloadStore.manager(applicationContext)
        VividDownloadStore.resumePending(this)
        VividTorrentDownloadEngine.resumePending(this)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            // Shrink the WebView's actual viewport. Padding WebView directly
            // leaves fixed-position website bars at the full-screen edge on
            // several Android WebView versions.
            view.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(content)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        if (welcomeComplete) {
            if (savedInstanceState != null) {
                webView.restoreState(savedInstanceState)
                updateTrustedPage(webView.url)
            } else {
                webView.loadUrl("$SITE_ORIGIN/home.html")
            }
        }
    }

    private fun finishWelcome(container: FrameLayout, destination: String) {
        welcomePreferences.edit().putBoolean(WELCOME_COMPLETED, true).apply()
        container.removeViewAt(container.childCount - 1)
        webView.visibility = View.VISIBLE
        webView.loadUrl(destination)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        trustedVividPage = false
        pendingAudioPermission?.deny()
        pendingAudioPermission = null
        webView.stopLoading()
        webView.loadUrl("about:blank")
        webView.removeAllViews()
        webView.destroy()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != AUDIO_PERMISSION_REQUEST) return
        val request = pendingAudioPermission ?: return
        pendingAudioPermission = null
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        if (granted && request.resources.all { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }) {
            request.grant(request.resources)
        } else {
            request.deny()
        }
    }

    private inner class VividChromeClient : WebChromeClient() {
        override fun onCreateWindow(
            view: WebView,
            isDialog: Boolean,
            isUserGesture: Boolean,
            resultMsg: android.os.Message
        ): Boolean = false

        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                val audioOnly = request.resources.isNotEmpty() &&
                    request.resources.all { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
                if (!audioOnly) {
                    request.deny()
                    return@runOnUiThread
                }
                if (ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(request.resources)
                } else {
                    pendingAudioPermission?.deny()
                    pendingAudioPermission = request
                    requestPermissions(
                        arrayOf(Manifest.permission.RECORD_AUDIO),
                        AUDIO_PERMISSION_REQUEST
                    )
                }
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pendingAudioPermission == request) pendingAudioPermission = null
        }
    }

    private inner class VividWebsiteClient : WebViewClient() {
        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            // WebViewClient navigation callbacks run on the UI thread.
            updateTrustedPage(url)
            super.onPageStarted(view, url, favicon)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            updateTrustedPage(url)
            super.onPageCommitVisible(view, url)
        }

        override fun shouldInterceptRequest(
            view: WebView?,
            request: WebResourceRequest
        ): WebResourceResponse? {
            val uri = request.url
            // Suppress the advertising modules only inside this native app.
            // The actual website remains unchanged in normal browsers.
            if (uri.isAdvertisingHost()) return emptyResponse("text/plain")
            if (uri.isWebsiteOrigin() && uri.path.orEmpty().trimStart('/').lowercase(Locale.ROOT) in ADVERTISING_MODULES) {
                return emptyResponse("text/javascript")
            }
            if (request.method != "GET" || !uri.isWebsiteOrigin()) return null

            val relativePath = uri.path.orEmpty().trimStart('/').ifBlank { "index.html" }
            if (relativePath.split('/').any { it == "." || it == ".." }) return null

            return try {
                val stream = assets.open(relativePath)
                WebResourceResponse(
                    mimeTypeFor(relativePath),
                    if (mimeTypeFor(relativePath).startsWith("text/") ||
                        relativePath.endsWith(".json") ||
                        relativePath.endsWith(".svg")
                    ) "UTF-8" else null,
                    stream
                )
            } catch (_: FileNotFoundException) {
                // Dynamic APIs and server-rendered routes remain served by Pages.
                null
            } catch (_: IllegalArgumentException) {
                null
            }
        }

        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest
        ): Boolean {
            if (!request.isForMainFrame) return false
            val uri = request.url
            // Never send known ad-provider redirects to the external browser.
            if (uri.isAdvertisingHost()) return true
            if (uri.scheme == "https" && (
                    uri.isWebsiteOrigin() ||
                    uri.host == "vivid-cinema.firebaseapp.com" ||
                    uri.host == "accounts.google.com" ||
                    uri.host == "www.google.com"
                )
            ) return false

            return try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                true
            } catch (_: Exception) {
                true
            }
        }
    }

    private fun Uri.isWebsiteOrigin(): Boolean =
        scheme == "https" && host?.lowercase(Locale.ROOT) in WEBSITE_HOSTS

    private fun Uri.isAdvertisingHost(): Boolean {
        val hostname = host?.lowercase(Locale.ROOT)?.trimEnd('.') ?: return false
        return ADVERTISING_HOSTS.any { hostname == it || hostname.endsWith(".$it") }
    }

    private fun emptyResponse(mimeType: String) = WebResourceResponse(
        mimeType,
        "UTF-8",
        ByteArrayInputStream(ByteArray(0))
    )

    private fun mimeTypeFor(path: String): String = when (
        path.substringAfterLast('.', "").lowercase(Locale.ROOT)
    ) {
        "html", "htm" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "json", "webmanifest" -> "application/json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "avif" -> "image/avif"
        "ico" -> "image/x-icon"
        "woff" -> "font/woff"
        "woff2" -> "font/woff2"
        "ttf" -> "font/ttf"
        "mp4", "m4v" -> "video/mp4"
        "webm" -> "video/webm"
        "mp3" -> "audio/mpeg"
        "m4a" -> "audio/mp4"
        "vtt" -> "text/vtt"
        "xml" -> "application/xml"
        "txt" -> "text/plain"
        else -> "application/octet-stream"
    }

    companion object {
        private const val SITE_ORIGIN = "https://vivid-cinema.pages.dev"
        private const val WELCOME_PREFS = "vivid_first_launch"
        private const val WELCOME_COMPLETED = "welcome_completed"
        private const val AUDIO_PERMISSION_REQUEST = 4102
        private val WEBSITE_HOSTS = setOf("vivid-cinema.pages.dev", "www.vivid-cinema.pages.dev")
        private val ADVERTISING_MODULES = setOf(
            "scripts/advertising.js",
            "scripts/adult-advertising.js"
        )
        private val ADVERTISING_HOSTS = setOf(
            "bancadeltempoidea.org",
            "aarems.org",
            "watchful-beyond.com",
            "ptekuwiny.pro",
            "prizefamily.com"
        )
    }
}
