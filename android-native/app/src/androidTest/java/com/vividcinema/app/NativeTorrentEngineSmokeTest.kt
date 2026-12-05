package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vividcinema.app.data.download.NativeTorrentEngine
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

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
        } finally {
            engine.close()
        }
        assertFalse("SessionManager must stop cleanly", engine.isStarted())
    }
}
