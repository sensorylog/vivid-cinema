package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vividcinema.app.data.download.NativeTorrentEngine
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/**
 * Exercises the packaged libtorrent JNI library on-device.
 * A Kotlin compile alone cannot detect a missing ABI library, JNI load failure,
 * or a native crash while creating/stopping SessionManager. This test keeps the
 * session empty and never contacts torrent indexes or downloads third-party data.
 */
@RunWith(AndroidJUnit4::class)
class NativeTorrentEngineSmokeTest {
    @Test
    fun packagedLibtorrentSessionStartsAndStopsSafely() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        try {
            assertTrue("libtorrent4j JNI version must be available", engine.engineVersion().isNotBlank())
            assertFalse("A new engine must not start eagerly", engine.isStarted())
            engine.start()
            assertTrue("SessionManager must report a started session", engine.isStarted())
            assertTrue("An empty session must not fabricate download jobs", engine.snapshots().isEmpty())

            // Exercise the same JNI path used after the user chooses a release:
            // submit a syntactically valid, intentionally unseeded magnet. No
            // copyrighted payload is requested and no successful transfer is assumed.
            val infoHash = UUID.randomUUID().toString().replace("-", "").take(40)
            val id = engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "ci-smoke",
                    contentId = "movie:550",
                    releaseId = "ci-smoke-release",
                    displayTitle = "Vivid native transfer smoke test",
                    magnetUri = "magnet:?xt=urn:btih:$infoHash&dn=Vivid-CI-Smoke",
                    explicitlyAuthorizedForOffline = false,
                    locallyDiscovered = true
                )
            )
            assertTrue("The selected magnet must be recorded", engine.snapshots("ci-smoke").any { it.id == id })
            Thread.sleep(1_500L)
            assertTrue("The transfer record must survive asynchronous libtorrent alerts", engine.snapshots("ci-smoke").any { it.id == id })
        } finally {
            engine.close()
            context.filesDir.resolve("native-transfers").deleteRecursively()
        }
        assertFalse("SessionManager must stop cleanly", engine.isStarted())
    }
}
