package com.vividcinema.app.core.profile

import java.io.IOException
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** Matches the website profile PIN verifier: PBKDF2-HMAC-SHA256, 32 bytes, base64url. */
object ProfilePinHasher {
    fun decodeSalt(value: String): ByteArray {
        val normalized = value.replace('-', '+').replace('_', '/')
        val decoded = Base64.getDecoder().decode(normalized + "=".repeat((4 - normalized.length % 4) % 4))
        if (decoded.size != 16) throw IOException("Profile PIN security data is invalid.")
        return decoded
    }

    fun derive(pin: String, salt: ByteArray, iterations: Int): String {
        if (!Regex("^\\d{4}$").matches(pin)) throw IOException("Enter the four-digit profile PIN.")
        if (salt.size != 16 || iterations !in 100_000..1_000_000) {
            throw IOException("Profile PIN security settings are invalid.")
        }
        val spec = PBEKeySpec(pin.toCharArray(), salt, iterations, 256)
        return try {
            val bytes = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
            Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        } finally {
            spec.clearPassword()
        }
    }
}
