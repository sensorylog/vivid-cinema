package com.vividcinema.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.vividcinema.app.BuildConfig
import com.vividcinema.app.data.auth.FirebaseBootstrap
import com.vividcinema.app.data.download.NativeDownloadRepository
import com.vividcinema.app.ui.VividApp
import com.vividcinema.app.ui.VividNativeTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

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
