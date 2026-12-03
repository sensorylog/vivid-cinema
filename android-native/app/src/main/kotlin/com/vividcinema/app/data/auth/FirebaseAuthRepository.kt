package com.vividcinema.app.data.auth

import com.google.firebase.auth.AuthStateListener
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.UserProfileChangeRequest
import com.google.firebase.appcheck.FirebaseAppCheck
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await

class FirebaseAuthRepository internal constructor(
    private val auth: FirebaseAuth,
    private val firestore: FirebaseFirestore,
    private val appCheck: FirebaseAppCheck
) {
    val currentUser: FirebaseUser?
        get() = auth.currentUser

    fun addAuthStateListener(listener: AuthStateListener) = auth.addAuthStateListener(listener)

    fun removeAuthStateListener(listener: AuthStateListener) = auth.removeAuthStateListener(listener)

    suspend fun signIn(email: String, password: String): FirebaseUser {
        val user = auth.signInWithEmailAndPassword(email.trim(), password).await().user
            ?: error("Firebase did not return an account.")
        syncAccountRecord(user)
        return user
    }

    suspend fun createAccount(displayName: String, email: String, password: String) {
        val user = auth.createUserWithEmailAndPassword(email.trim(), password).await().user
            ?: error("Firebase did not create the account.")
        val name = displayName.trim()
        if (name.isNotEmpty()) {
            user.updateProfile(
                UserProfileChangeRequest.Builder().setDisplayName(name).build()
            ).await()
        }
        syncAccountRecord(user)
        sendVerificationEmail(user)
        // Match Vivid's verified-email gate: a newly registered account is not
        // left signed in until its email has been verified.
        auth.signOut()
    }

    suspend fun sendPasswordReset(email: String) {
        auth.sendPasswordResetEmail(email.trim()).await()
    }

    suspend fun sendVerificationEmail(user: FirebaseUser = currentUser ?: error("Sign in and try again.")) {
        if (user.isEmailVerified) return
        val idToken = user.getIdToken(true).await().token ?: error("Your Vivid sign-in needs refreshing.")
        val appCheckToken = appCheck.getAppCheckToken(false).await().token
        withContext(Dispatchers.IO) {
            val connection = (URL(API_ORIGIN + "/api/send-verification").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 15_000
                doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Authorization", "Bearer " + idToken)
                setRequestProperty("X-Vivid-Client", "android-native")
                setRequestProperty("X-Firebase-AppCheck", appCheckToken)
            }
            try {
                connection.outputStream.use { it.write(JSONObject().toString().toByteArray(Charsets.UTF_8)) }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val response = runCatching { JSONObject(body) }.getOrElse { JSONObject() }
                if (status !in 200..299 || !response.optBoolean("ok", false)) {
                    throw IllegalStateException(response.optString("message").ifBlank { "Vivid couldn't send the verification email. Please retry." })
                }
            } finally { connection.disconnect() }
        }
    }

    suspend fun refreshCurrentUser(): FirebaseUser? {
        val user = currentUser ?: return null
        user.reload().await()
        return auth.currentUser
    }

    suspend fun signInWithGoogleIdToken(idToken: String): FirebaseUser {
        val credential = GoogleAuthProvider.getCredential(idToken, null)
        val user = auth.signInWithCredential(credential).await().user
            ?: error("Google did not return a Vivid account.")
        if (!user.isEmailVerified) {
            auth.signOut()
            throw EmailVerificationRequiredException()
        }
        syncAccountRecord(user)
        return user
    }

    suspend fun signInWithCustomToken(customToken: String): FirebaseUser {
        val user = auth.signInWithCustomToken(customToken).await().user
            ?: error("Vivid could not open the selected profile session.")
        syncAccountRecord(user)
        return user
    }

    private suspend fun syncAccountRecord(user: FirebaseUser) {
        val reference = firestore.collection("users").document(user.uid)
        val snapshot = reference.get().await()
        val provider = if (user.providerData.any { it.providerId == "google.com" }) "google.com" else "password"
        val data = hashMapOf<String, Any?>(
            "displayName" to (user.displayName ?: ""),
            "email" to user.email,
            "provider" to provider,
            "updatedAt" to FieldValue.serverTimestamp()
        )
        if (!snapshot.exists() || !snapshot.contains("createdAt")) data["createdAt"] = FieldValue.serverTimestamp()
        reference.set(data, com.google.firebase.firestore.SetOptions.merge()).await()
    }

    fun signOut() = auth.signOut()

    private companion object { const val API_ORIGIN = "https://vivid-cinema.pages.dev" }
}

class EmailVerificationRequiredException : IllegalStateException(
    "Please verify your email address using the link we sent you, then sign in again."
)
