package com.vividcinema.app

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
import com.vividcinema.app.ui.VividApp
import com.vividcinema.app.ui.VividNativeTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Draw edge-to-edge; Compose applies safe drawing insets so content never
        // collides with status bars, gesture navigation, rounded corners or cutouts.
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

        val firebaseRuntime = FirebaseBootstrap.initialize(applicationContext)
        val downloadRepository = NativeDownloadRepository(applicationContext, firebaseRuntime.downloadAuthorizationRepository)
        downloadRepository.restoreTorrentTransfers()

        setContent {
            VividNativeTheme {
                VividApp(
                    authRepository = firebaseRuntime.authRepository,
                    profileRepository = firebaseRuntime.profileRepository,
                    catalogRepository = firebaseRuntime.catalogRepository,
                    libraryRepository = firebaseRuntime.libraryRepository,
                    premiumRepository = firebaseRuntime.premiumRepository,
                    googleWebClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID,
                    configurationError = firebaseRuntime.configurationError,
                    downloadRepository = downloadRepository
                )
            }
        }
    }
}
