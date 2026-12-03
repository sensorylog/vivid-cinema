package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vividcinema.app.data.download.NativeTorrentEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeTorrentEngineTest {
    @Test
    fun nativeSessionStartsAndStopsOnDevice() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        assertEquals("2.1.0-39", engine.engineVersion())
        engine.start()
        engine.close()
    }

    @Test
    fun unapprovedOfflineSourceIsRejectedBeforeSessionStarts() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        try {
            engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    contentId = "sample-title",
                    displayTitle = "Sample title",
                    magnetUri = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789",
                    explicitlyAuthorizedForOffline = false
                )
            )
            fail("Unapproved offline sources must be rejected")
        } catch (_: IllegalArgumentException) {
            // Expected: authorization is checked before the native session starts.
        } finally {
            engine.close()
        }
    }
}
