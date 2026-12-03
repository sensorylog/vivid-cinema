package com.vividcinema.app.data.auth

import com.google.firebase.auth.AuthStateListener
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.UserProfileChangeRequest
import kotlinx.coroutines.tasks.await

class FirebaseAuthRepository internal constructor(
    private val auth: FirebaseAuth
) {
    val currentUser: FirebaseUser?
        get() = auth.currentUser

    fun addAuthStateListener(listener: AuthStateListener) = auth.addAuthStateListener(listener)

    fun removeAuthStateListener(listener: AuthStateListener) = auth.removeAuthStateListener(listener)

    suspend fun signIn(email: String, password: String): FirebaseUser {
        val user = auth.signInWithEmailAndPassword(email.trim(), password).await().user
            ?: error("Firebase did not return an account.")
        if (!user.isEmailVerified) {
            auth.signOut()
            throw EmailVerificationRequiredException()
        }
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
        user.sendEmailVerification().await()
        // Match Vivid's verified-email gate: a newly registered account is not
        // left signed in until its email has been verified.
        auth.signOut()
    }

    suspend fun sendPasswordReset(email: String) {
        auth.sendPasswordResetEmail(email.trim()).await()
    }

    suspend fun signInWithCustomToken(customToken: String): FirebaseUser {
        return auth.signInWithCustomToken(customToken).await().user
            ?: error("Vivid could not open the selected profile session.")
    }

    fun signOut() = auth.signOut()
}

class EmailVerificationRequiredException : IllegalStateException(
    "Please verify your email address using the link we sent you, then sign in again."
)
