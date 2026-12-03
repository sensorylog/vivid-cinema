package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.libtorrent4j.swig.libtorrent

@RunWith(AndroidJUnit4::class)
class LibtorrentNativeSmokeTest {
    @Test
    fun nativeLibraryLoadsAndReportsSupportedProtocols() {
        // This crosses the JNI boundary and fails if the device ABI is missing
        // the matching libtorrent4j native library or its transitive dependencies.
        assertTrue("libtorrent4j JNI should expose at least one protocol", libtorrent.getNum_protocols() > 0)
    }
}
