package com.vividcinema.app.core.profile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException

class ProfilePinHasherTest {
    @Test fun verifierMatchesTheWebsitePbkdf2Contract() {
        val salt = ByteArray(16) { it.toByte() }
        assertEquals(
            "nznZxxwixMRZvCy6zG104hhBhdZx2R8KNKaDRBOghJ0",
            ProfilePinHasher.derive("1234", salt, 600000)
        )
    }

    @Test fun decoderAcceptsBase64UrlSalt() {
        val salt = ByteArray(16) { it.toByte() }
        val encoded = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(salt)
        assertEquals(salt.toList(), ProfilePinHasher.decodeSalt(encoded).toList())
    }

    @Test fun invalidPinAndSecurityParametersAreRejected() {
        assertThrows(IOException::class.java) {
            ProfilePinHasher.derive("12a4", ByteArray(16), 600000)
        }
        assertThrows(IOException::class.java) {
            ProfilePinHasher.derive("1234", ByteArray(8), 600000)
        }
        assertThrows(IOException::class.java) {
            ProfilePinHasher.derive("1234", ByteArray(16), 1000)
        }
    }
}
