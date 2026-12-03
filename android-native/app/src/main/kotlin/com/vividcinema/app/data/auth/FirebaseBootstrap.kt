package com.vividcinema.app.data.auth

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.appcheck.AppCheckProviderFactory
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.vividcinema.app.BuildConfig
import com.vividcinema.app.data.profile.NativeProfileRepository
import com.vividcinema.app.data.profile.ProfileSessionStore

data class FirebaseRuntime(
    val authRepository: FirebaseAuthRepository?,
    val profileRepository: NativeProfileRepository?,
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
                FirebaseRuntime(null, null, "Firebase could not initialize. Check the native Firebase app configuration.")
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
                FirebaseAppCheck.getInstance(app).installAppCheckProviderFactory(providerFactory)
                val authRepository = FirebaseAuthRepository(FirebaseAuth.getInstance(app))
                val profileRepository = NativeProfileRepository(authRepository, ProfileSessionStore(context), FirebaseFirestore.getInstance(app))
                FirebaseRuntime(authRepository, profileRepository, null)
            }
        } catch (error: Exception) {
            Log.e(TAG, "Native Firebase initialization failed", error)
            FirebaseRuntime(
                null,
                null,
                "Firebase initialization failed. Check the Android app registration, App Check provider and API key restrictions."
            )
        }
    }
}
