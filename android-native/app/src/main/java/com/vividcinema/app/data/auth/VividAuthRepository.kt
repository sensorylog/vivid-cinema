package com.vividcinema.app.data.auth

import android.content.Context
import android.content.MutableContextWrapper
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.FirebaseAuth
import com.vividcinema.app.core.config.VividAppConfig
import com.vividcinema.app.core.network.VividHttpClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

class VividAuthRepository(context: Context) {
    private val auth: FirebaseAuth
    init {
        val app = FirebaseApp.getApps(context).firstOrNull { it.name == "VividCinemaNative" }
            ?: FirebaseApp.initializeApp(context, FirebaseOptions.Builder()
                .setApplicationId(VividAppConfig.FIREBASE_APP_ID)
                .setApiKey(VividAppConfig.FIREBASE_API_KEY)
                .setProjectId(VividAppConfig.FIREBASE_PROJECT_ID)
                .setStorageBucket(VividAppConfig.FIREBASE_STORAGE_BUCKET).build(), "VividCinemaNative")
        auth = FirebaseAuth.getInstance(app)
    }
    val firebaseAuth get() = auth
    val currentUser get() = auth.currentUser

    suspend fun signIn(email: String, password: String) {
        val user = auth.signInWithEmailAndPassword(email.trim(), password).await().user
            ?: throw IOException("Vivid could not complete sign-in.")
        if (!user.isEmailVerified) {
            auth.signOut()
            throw IOException("Please verify your email before signing in. Check your inbox, or resend the verification email below.")
        }
    }

    suspend fun signUp(email: String, password: String) {
        val user = auth.createUserWithEmailAndPassword(email.trim(), password).await().user
            ?: throw IOException("Vivid could not create your account.")
        try {
            sendVerificationEmail(user)
        } catch (error: Exception) {
            throw IOException("Your account was created, but Vivid could not send the verification email. Use Resend verification below to try again.", error)
        } finally {
            auth.signOut()
        }
    }

    suspend fun resendVerification(email: String, password: String): String {
        val user = auth.signInWithEmailAndPassword(email.trim(), password).await().user
            ?: throw IOException("Vivid could not verify this account.")
        try {
            if (user.isEmailVerified) return "Your email is already verified. Sign in normally."
            sendVerificationEmail(user)
            return "Verification email sent. Check your inbox and spam folder."
        } finally {
            auth.signOut()
        }
    }

    private suspend fun sendVerificationEmail(user: com.google.firebase.auth.FirebaseUser) {
        val token = user.getIdToken(true).await()?.token
            ?: throw IOException("Vivid could not refresh your sign-in token.")
        val body = JSONObject().toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val request = Request.Builder()
            .url("https://vivid-cinema-api.vercel.app/api/send-verification")
            .header("Authorization", "Bearer " + token)
            .header("Origin", VividAppConfig.CANONICAL_WEB_ORIGIN)
            .post(body)
            .build()
        withContext(Dispatchers.IO) {
            VividHttpClient.client.newCall(request).execute().use { response ->
                val result = runCatching { JSONObject(response.body?.string() ?: "{}") }.getOrDefault(JSONObject())
                if (!response.isSuccessful || !result.optBoolean("ok")) {
                    throw IOException(result.optString("message").takeIf { it.isNotBlank() }
                        ?: "Vivid could not send the verification email.")
                }
            }
        }
    }

    suspend fun signInWithGoogle(context: Context) {
        val option = GetSignInWithGoogleOption.Builder(VividAppConfig.GOOGLE_WEB_CLIENT_ID).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val credentialContext = MutableContextWrapper(context)
        val response = CredentialManager.create(context).getCredential(credentialContext, request)
        val credential = response.credential
        if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            throw IOException("Google did not return a supported sign-in credential.")
        }
        val idToken = try {
            GoogleIdTokenCredential.createFrom(credential.data).idToken
        } catch (error: GoogleIdTokenParsingException) {
            throw IOException("Google returned an invalid sign-in response. Please try again.", error)
        }
        val user = auth.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await().user
            ?: throw IOException("Vivid could not complete Google sign-in.")
        if (!user.isEmailVerified) {
            auth.signOut()
            throw IOException("This Google account could not be verified by Firebase.")
        }
    }

    suspend fun resetPassword(email: String) { auth.sendPasswordResetEmail(email.trim()).await() }
    fun signOut() = auth.signOut()
}
