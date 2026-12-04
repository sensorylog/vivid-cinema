package com.vividcinema.app

import android.app.AlertDialog
import android.graphics.Color as AndroidColor
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.vividcinema.app.BuildConfig
import com.vividcinema.app.data.auth.FirebaseBootstrap
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.data.download.WebSessionState
import com.vividcinema.app.data.update.AndroidAppUpdater
import com.vividcinema.app.ui.HybridVividApp
import com.vividcinema.app.ui.VividNativeTheme

class MainActivity : ComponentActivity() {
    private var appUpdater: AndroidAppUpdater? = null
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Let the website own the full-bleed viewport and its CSS safe-area insets.
        // Compose must not shrink the WebView first: viewport-fit=cover pages already
        // place fixed panels, bottom navigation and player controls around system bars.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = AndroidColor.TRANSPARENT
        window.navigationBarColor = AndroidColor.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        appUpdater = AndroidAppUpdater(this)

        val firebaseRuntime = FirebaseBootstrap.initialize(applicationContext)
        val webSession = WebSessionState()
        firebaseRuntime.downloadAuthorizationRepository?.setExternalIdTokenProvider { webSession.idToken }
        val downloadRepository = NativeDownloadRepository(applicationContext, firebaseRuntime.downloadAuthorizationRepository)
        downloadRepository.restoreTorrentTransfers()

        setContent {
            VividNativeTheme {
                HybridVividApp(
                    activity = this,
                    catalog = firebaseRuntime.catalogRepository,
                    authRepository = firebaseRuntime.authRepository,
                    googleWebClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID,
                    downloads = downloadRepository,
                    webSession = webSession
                )
            }
        }

        // Check quietly at launch; users only see a prompt when a newer release exists.
        window.decorView.postDelayed({
            appUpdater?.checkForUpdate { update ->
                if (!isFinishing && !isDestroyed) {
                    AlertDialog.Builder(this)
                        .setTitle("Vivid Cinema update")
                        .setMessage("Version ${update.versionName} is ready. Update now to get the latest improvements.")
                        .setNegativeButton("Later", null)
                        .setPositiveButton("Update") { _, _ -> appUpdater?.downloadAndInstall(update) }
                        .show()
                }
            }
        }, 1200L)
    }

    override fun onDestroy() {
        appUpdater?.dispose()
        appUpdater = null
        super.onDestroy()
    }
}
