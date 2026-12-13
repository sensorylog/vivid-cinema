package com.vividcinema.app.download

import org.junit.Assert.assertTrue
import org.junit.Test

class OfflinePlaybackErrorsTest {
    @Test fun identifiesUnisocTenBitHevcCapabilityFailures() {
        val message = OfflinePlaybackErrors.message("Decoder failed: c2.unisoc.hevc.decoder format_supported=NO_EXCEEDS_CAPABILITIES 10bit")
        assertTrue(message.contains("HEVC / H.265"))
        assertTrue(message.contains("H.264 / AVC"))
    }

    @Test fun identifiesDamagedOrIncompleteFiles() {
        val message = OfflinePlaybackErrors.message("ParserException: unexpected end of input, truncated file")
        assertTrue(message.contains("incomplete or damaged"))
    }

    @Test fun identifiesMissingFiles() {
        val message = OfflinePlaybackErrors.message("open failed: ENOENT")
        assertTrue(message.contains("moved, removed or incompletely saved"))
    }

    @Test fun providesSafeFallbackForUnknownFailures() {
        val message = OfflinePlaybackErrors.message("Unknown playback failure")
        assertTrue(message.contains("try another release"))
    }
}
