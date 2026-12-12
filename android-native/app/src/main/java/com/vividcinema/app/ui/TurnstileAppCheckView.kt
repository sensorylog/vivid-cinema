package com.vividcinema.app.ui

import android.graphics.Color as AndroidColor
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView

/**
 * Obtains the same Cloudflare Turnstile-backed Firebase App Check token used
 * by Vivid's web client. The WebView is only a verification surface; it does
 * not host app navigation or product screens.
 */
@Composable
fun TurnstileAppCheckView(
    onToken: (String, Long) -> Unit,
    onError: (String) -> Unit
) {
    val context = LocalContext.current
    val latestOnToken = rememberUpdatedState(onToken)
    val latestOnError = rememberUpdatedState(onError)
    val webViewState = remember { mutableStateOf<WebView?>(null) }

    DisposableEffect(Unit) {
        onDispose {
            webViewState.value?.let { webView ->
                webView.stopLoading()
                webView.removeJavascriptInterface("NativeBridge")
                webView.destroy()
            }
            webViewState.value = null
        }
    }

    AndroidView(
        factory = { viewContext ->
            WebView(viewContext).apply {
                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.javaScriptCanOpenWindowsAutomatically = false
                settings.setSupportMultipleWindows(false)
                setBackgroundColor(AndroidColor.TRANSPARENT)
                webChromeClient = WebChromeClient()
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        val url = request.url
                        return url.scheme != "https" || url.host !in setOf(
                            "vivid-cinema.pages.dev",
                            "challenges.cloudflare.com"
                        )
                    }
                }
                addJavascriptInterface(object {
                    @JavascriptInterface
                    fun onToken(token: String, expiresAt: String) {
                        val expiry = expiresAt.toLongOrNull() ?: 0L
                        Handler(Looper.getMainLooper()).post {
                            if (token.isNotBlank() && expiry > System.currentTimeMillis()) {
                                latestOnToken.value(token, expiry)
                            } else {
                                latestOnError.value("Cloudflare returned an invalid App Check token.")
                            }
                        }
                    }

                    @JavascriptInterface
                    fun onError(message: String) {
                        Handler(Looper.getMainLooper()).post {
                            latestOnError.value(message.take(300).ifBlank { "Cloudflare verification failed. Please retry." })
                        }
                    }
                }, "NativeBridge")
                webViewState.value = this
                loadDataWithBaseURL(
                    "https://vivid-cinema.pages.dev/",
                    VERIFICATION_HTML,
                    "text/html",
                    "UTF-8",
                    null
                )
            }
        },
        modifier = Modifier.fillMaxWidth().height(124.dp)
    )
}

private val VERIFICATION_HTML = """
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html,body{margin:0;padding:0;background:transparent;color:#d5d9e2;font:13px system-ui,sans-serif}
body{display:flex;align-items:center;justify-content:center;min-height:116px}
#status{text-align:center;padding:8px 12px}
#widget{display:flex;justify-content:center;min-height:65px}
</style>
</head>
<body>
<div>
  <div id="status">Connecting to Vivid's secure verification…</div>
  <div id="widget"></div>
</div>
<script>
(function(){
  let settled = false;
  const status = document.getElementById("status");
  function fail(message) {
    if (settled) return;
    settled = true;
    status.textContent = message;
    NativeBridge.onError(message);
  }
  fetch("/api/app-check", {
    method:"GET", credentials:"same-origin", cache:"no-store",
    headers:{"Accept":"application/json"}
  }).then(async response => {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok !== true || typeof payload.siteKey !== "string" || !payload.siteKey) {
      throw new Error(payload.message || "Vivid secure verification is not configured.");
    }
    return payload.siteKey;
  }).then(siteKey => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onerror = () => fail("Cloudflare verification could not load. Check your connection and retry.");
    script.onload = () => {
      if (!window.turnstile || typeof window.turnstile.render !== "function") {
        fail("Cloudflare verification did not initialize.");
        return;
      }
      try {
        const widgetId = window.turnstile.render("#widget", {
          sitekey:siteKey,
          action:"vivid_app_check",
          execution:"execute",
          appearance:"interaction-only",
          callback: turnstileToken => {
            if (settled) return;
            status.textContent = "Finishing secure verification…";
            fetch("/api/app-check", {
              method:"POST", mode:"same-origin", credentials:"omit", cache:"no-store",
              headers:{"Content-Type":"application/json"},
              body:JSON.stringify({turnstileToken})
            }).then(async response => {
              const payload = await response.json().catch(() => ({}));
              if (!response.ok || payload.ok !== true || typeof payload.token !== "string" ||
                  !Number.isFinite(payload.expireTimeMillis)) {
                throw new Error(payload.message || "Vivid could not finish secure verification.");
              }
              settled = true;
              status.textContent = "Secure connection ready.";
              NativeBridge.onToken(payload.token, String(payload.expireTimeMillis));
            }).catch(error => fail(error.message || "Secure verification failed. Please retry."));
          },
          "error-callback":() => fail("Cloudflare couldn't verify this device. Please retry."),
          "expired-callback":() => fail("Cloudflare verification expired. Please retry.")
        });
        window.turnstile.execute(widgetId);
      } catch (error) {
        fail(error.message || "Cloudflare verification could not start.");
      }
    };
    document.head.appendChild(script);
  }).catch(error => fail(error.message || "Vivid secure verification is unavailable."));
  window.setTimeout(() => fail("Secure verification timed out. Please retry."), 25000);
})();
</script>
</body>
</html>
""".trimIndent()
