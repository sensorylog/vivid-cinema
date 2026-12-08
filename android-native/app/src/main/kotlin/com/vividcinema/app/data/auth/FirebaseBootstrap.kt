package com.vividcinema.app.data.auth

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.appcheck.AppCheckProviderFactory
import com.google.firebase.appcheck.FirebaseAppCheck
import com.vividcinema.app.data.catalog.NativeCatalogRepository
import com.vividcinema.app.data.library.NativeLibraryRepository
import com.vividcinema.app.data.download.DownloadAuthorizationRepository
import com.vividcinema.app.data.premium.NativePremiumRepository
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.vividcinema.app.BuildConfig
import com.vividcinema.app.data.profile.NativeProfileRepository
import com.vividcinema.app.data.profile.ProfileSessionStore

data class FirebaseRuntime(
    val authRepository: FirebaseAuthRepository?,
    val profileRepository: NativeProfileRepository?,
    val catalogRepository: NativeCatalogRepository?,
    val libraryRepository: NativeLibraryRepository?,
    val premiumRepository: NativePremiumRepository?,
    val downloadAuthorizationRepository: DownloadAuthorizationRepository?,
    val configurationError: String?
)

object FirebaseBootstrap {
    private const val TAG = "VividFirebase"

    fun initialize(context: Context): FirebaseRuntime {
        val valuesPresent = BuildConfig.FIREBASE_API_KEY.isNotBlank() &&
            BuildConfig.FIREBASE_APP_ID.isNotBlank() &&
            BuildConfig.FIREBASE_PROJECT_ID.isNotBlank()

        if (!valuesPresent) {
            return FirebaseRuntime(
                authRepository = null,
                profileRepository = null,
                catalogRepository = null,
                libraryRepository = null,
                premiumRepository = null,
                downloadAuthorizationRepository = null,
                configurationError = "Firebase Android app configuration is not installed yet. Add the native app values from the existing vivid-cinema Firebase project to your local Gradle properties or CI secrets."
            )
        }

        return try {
            val existing = runCatching { FirebaseApp.getInstance() }.getOrNull()
            val app = existing ?: FirebaseApp.initializeApp(
                context,
                FirebaseOptions.Builder()
                    .setApiKey(BuildConfig.FIREBASE_API_KEY)
                    .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                    .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                    .build()
            )

            if (app == null) {
                FirebaseRuntime(null, null, null, null, null, null, "Firebase could not initialize. Check the native Firebase app configuration.")
            } else {
                // App Check is initialized before Auth/Firestore are accessed.
                // The debug factory is loaded reflectively because its artifact
                // belongs only on the debug variant's classpath.
                val providerFactory: AppCheckProviderFactory =
                    if (BuildConfig.DEBUG) {
                        Class.forName("com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory")
                            .getMethod("getInstance").invoke(null) as AppCheckProviderFactory
                    } else {
                        PlayIntegrityAppCheckProviderFactory.getInstance()
                    }
                val appCheck = FirebaseAppCheck.getInstance(app)
                appCheck.installAppCheckProviderFactory(providerFactory)
                val auth = FirebaseAuth.getInstance(app)
                val firestore = FirebaseFirestore.getInstance(app)
                val authRepository = FirebaseAuthRepository(auth, firestore, appCheck)
                val profileRepository = NativeProfileRepository(authRepository, ProfileSessionStore(context), firestore, appCheck)
                val catalogRepository = NativeCatalogRepository(BuildConfig.TMDB_API_KEY)
                val libraryRepository = NativeLibraryRepository(auth, firestore)
                val premiumRepository = NativePremiumRepository(auth, appCheck)
                // Grant-based direct/adaptive downloads are intentionally not enabled:
                // the matching server-side authorization endpoint is not deployed.
                // The active on-device libtorrent flow needs no download server or grant.
                val downloadAuthorizationRepository: DownloadAuthorizationRepository? = null
                FirebaseRuntime(authRepository, profileRepository, catalogRepository, libraryRepository, premiumRepository, downloadAuthorizationRepository, null)
            }
        } catch (error: Exception) {
            Log.e(TAG, "Native Firebase initialization failed", error)
            FirebaseRuntime(
                null,
                null,
                null,
                null,
                null,
                null,
                "Firebase initialization failed. Check the Android app registration, App Check provider and API key restrictions."
            )
        }
    }
}
