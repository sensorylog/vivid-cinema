package com.vividcinema.app.data.auth

import android.content.Context
import android.util.Base64
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.tasks.await
import java.security.MessageDigest
import java.security.SecureRandom

class GoogleSignInRepository(
    private val context: Context,
    private val webClientId: String,
    private val authRepository: FirebaseAuthRepository
) {
    private val credentialManager = CredentialManager.create(context.applicationContext)

    suspend fun signIn() {
        authRepository.signInWithGoogleIdToken(requestGoogleIdToken())
    }

    /** Returns a Google ID token for the website Firebase SDK to sign in with the same identity. */
    suspend fun requestGoogleIdToken(): String {
        require(webClientId.isNotBlank()) { "Google sign-in is not configured for this Android app yet." }
        val rawNonce = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val nonce = Base64.encodeToString(rawNonce, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val hashedNonce = MessageDigest.getInstance("SHA-256").digest(nonce.toByteArray(Charsets.UTF_8))
        val nonceHash = Base64.encodeToString(hashedNonce, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        val option = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(webClientId)
            .setAutoSelectEnabled(false)
            .setNonce(nonceHash)
            .build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val result = credentialManager.getCredential(context, request)
        val googleCredential = GoogleIdTokenCredential.createFrom(result.credential.data)
        return googleCredential.idToken
    }
}
