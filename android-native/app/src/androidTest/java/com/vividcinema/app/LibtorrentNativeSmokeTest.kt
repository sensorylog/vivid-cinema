package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.libtorrent4j.LibTorrent

@RunWith(AndroidJUnit4::class)
class LibtorrentNativeSmokeTest {
    @Test
    fun nativeLibraryLoadsAndReportsVersion() {
        // Calling this method crosses JNI and verifies that the ABI-specific
        // libtorrent4j shared library is packaged and loadable on the device.
        assertFalse("libtorrent version must be available", LibTorrent.version().isBlank())
        assertTrue("expected pinned libtorrent4j release", LibTorrent.libtorrent4jVersion() == "2.1.0-39")
    }
}
