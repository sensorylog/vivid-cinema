package com.vividcinema.app.data.profile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class StoredProfileSession(val profileId: String, val sessionId: String)

/**
 * Stores only the opaque server session identifier, encrypted with an
 * Android Keystore AES-GCM key. PINs and derived PIN verifiers are never stored.
 */
class ProfileSessionStore(context: Context) {
    private val preferences = context.getSharedPreferences("vivid_profile_session_v1", Context.MODE_PRIVATE)

    fun save(uid: String, profileId: String, sessionId: String) {
        require(uid.isNotBlank() && PROFILE_ID.matches(profileId) && PROFILE_ID.matches(sessionId))
        val payload = JSONObject().put("profileId", profileId).put("sessionId", sessionId).toString()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val encrypted = cipher.iv + cipher.doFinal(payload.toByteArray(Charsets.UTF_8))
        preferences.edit().putString(uid, Base64.encodeToString(encrypted, Base64.NO_WRAP)).apply()
    }

    fun read(uid: String): StoredProfileSession? {
        val encoded = preferences.getString(uid, null) ?: return null
        return try {
            val encrypted = Base64.decode(encoded, Base64.NO_WRAP)
            require(encrypted.size > GCM_IV_BYTES)
            val iv = encrypted.copyOfRange(0, GCM_IV_BYTES)
            val ciphertext = encrypted.copyOfRange(GCM_IV_BYTES, encrypted.size)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            val json = JSONObject(String(cipher.doFinal(ciphertext), Charsets.UTF_8))
            val profileId = json.getString("profileId")
            val sessionId = json.getString("sessionId")
            if (!PROFILE_ID.matches(profileId) || !PROFILE_ID.matches(sessionId)) return null
            StoredProfileSession(profileId, sessionId)
        } catch (_: Exception) {
            clear(uid)
            null
        }
    }

    fun clear(uid: String) {
        preferences.edit().remove(uid).apply()
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE).run {
            init(
                KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setRandomizedEncryptionRequired(true)
                    .setKeySize(256)
                    .build()
            )
            generateKey()
        }
    }

    private companion object {
        const val ANDROID_KEY_STORE = "AndroidKeyStore"
        const val KEY_ALIAS = "vivid.profile.session.aes.v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val GCM_IV_BYTES = 12
        const val GCM_TAG_BITS = 128
        val PROFILE_ID = Regex("^[A-Za-z0-9_-]{1,64}$")
    }
}
