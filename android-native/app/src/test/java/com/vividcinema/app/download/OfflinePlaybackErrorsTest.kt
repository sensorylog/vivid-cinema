package com.vividcinema.app.download

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflinePlaybackErrorsTest {
    @Test fun explainsUnsupportedVideoFormatsWithoutTechnicalTerms() {
        val message = OfflinePlaybackErrors.message(
            "Decoder failed: c2.unisoc.hevc.decoder format_supported=NO_EXCEEDS_CAPABILITIES 10bit"
        )
        assertTrue(message.contains("isn't supported on this device"))
        assertTrue(message.contains("Try another version"))
        assertFalse(message.contains("HEVC"))
        assertFalse(message.contains("decoder"))
        assertFalse(message.contains("NO_EXCEEDS_CAPABILITIES"))
    }

    @Test fun identifiesDamagedOrIncompleteFilesInPlainLanguage() {
        val message = OfflinePlaybackErrors.message("ParserException: unexpected end of input, truncated file")
        assertTrue(message.contains("download may be incomplete"))
    }

    @Test fun identifiesMissingFilesInPlainLanguage() {
        val message = OfflinePlaybackErrors.message("open failed: ENOENT")
        assertTrue(message.contains("download is unavailable"))
    }

    @Test fun providesSafeFallbackForUnknownFailures() {
        val message = OfflinePlaybackErrors.message("Unknown playback failure")
        assertTrue(message.contains("We couldn't play this video"))
        assertFalse(message.contains("Unknown playback failure"))
    }
}
