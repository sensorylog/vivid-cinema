package com.vividcinema.app.data.auth

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.vividcinema.app.core.config.VividAppConfig
import kotlinx.coroutines.tasks.await

class VividAuthRepository(context: Context) {
    private val auth: FirebaseAuth
    init {
        val app = FirebaseApp.getApps(context).firstOrNull { it.name == "VividCinemaNative" }
            ?: FirebaseApp.initializeApp(context, FirebaseOptions.Builder()
                .setApplicationId(VividAppConfig.FIREBASE_APP_ID)
                .setApiKey(VividAppConfig.FIREBASE_API_KEY)
                .setProjectId(VividAppConfig.FIREBASE_PROJECT_ID)
                .setStorageBucket("vivid-cinema.firebasestorage.app").build(), "VividCinemaNative")
        auth = FirebaseAuth.getInstance(app)
    }
    val firebaseAuth get() = auth
    val currentUser get() = auth.currentUser
    suspend fun signIn(email: String, password: String) { auth.signInWithEmailAndPassword(email.trim(), password).await() }
    suspend fun signUp(email: String, password: String) { auth.createUserWithEmailAndPassword(email.trim(), password).await() }
    suspend fun resetPassword(email: String) { auth.sendPasswordResetEmail(email.trim()).await() }
    fun signOut() = auth.signOut()
}
