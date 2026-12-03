package com.vividcinema.app.data.auth

import com.google.firebase.auth.AuthStateListener
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.UserProfileChangeRequest
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.tasks.await

class FirebaseAuthRepository internal constructor(
    private val auth: FirebaseAuth,
    private val firestore: FirebaseFirestore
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
        user.sendEmailVerification().await()
        // Match Vivid's verified-email gate: a newly registered account is not
        // left signed in until its email has been verified.
        auth.signOut()
    }

    suspend fun sendPasswordReset(email: String) {
        auth.sendPasswordResetEmail(email.trim()).await()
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
}

class EmailVerificationRequiredException : IllegalStateException(
    "Please verify your email address using the link we sent you, then sign in again."
)
