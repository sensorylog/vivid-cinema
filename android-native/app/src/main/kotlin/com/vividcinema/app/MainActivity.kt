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
    private var nativeDownloads: NativeDownloadRepository? = null
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep WebView and native screens inside Android's safe content area.
        // Edge-to-edge transparent bars allowed fixed controls to sit underneath
        // the status and gesture-navigation bars on real phones.
        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = AndroidColor.rgb(7, 13, 24)
        window.navigationBarColor = AndroidColor.rgb(7, 13, 24)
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
        nativeDownloads = downloadRepository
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
                        .setNegativeButton("Later") { _, _ -> appUpdater?.dismiss(update.versionCode) }
                        .setPositiveButton("Update") { _, _ -> appUpdater?.downloadAndInstall(update) }
                        .show()
                }
            }
        }, 1200L)
    }

    override fun onDestroy() {
        appUpdater?.dispose()
        appUpdater = null
        nativeDownloads?.close()
        nativeDownloads = null
        super.onDestroy()
    }
}
