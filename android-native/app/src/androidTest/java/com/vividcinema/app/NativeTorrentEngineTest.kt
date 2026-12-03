package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vividcinema.app.data.download.NativeTorrentEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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
                    profileId = "profile-test",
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
    @Test
    fun pausedTransferMetadataSurvivesEngineRecreation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val contentId = "recovery-" + java.util.UUID.randomUUID().toString()
        val magnet = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789&dn=RecoveryFixture"
        val first = NativeTorrentEngine(context)
        var jobId: String? = null
        try {
            jobId = first.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "profile-recovery",
                    contentId = contentId,
                    releaseId = "release-720p",
                    displayTitle = "Recovery fixture",
                    magnetUri = magnet,
                    explicitlyAuthorizedForOffline = true,
                    authorizationGrant = "instrumentation-recovery-grant",
                    authorizationExpiresAtEpochMs = System.currentTimeMillis() + 60_000
                )
            )
            first.pause(jobId!!)
        } finally {
            first.close()
        }
        val restored = NativeTorrentEngine(context)
        try {
            val saved = restored.snapshots("profile-recovery").firstOrNull { it.id == jobId }
            assertTrue("Paused transfer should survive engine recreation", saved != null)
            assertEquals("paused", saved?.status)
            assertEquals("release-720p", saved?.releaseId)
            try {
                restored.resume(jobId!!, "expired-grant", System.currentTimeMillis() - 1)
                fail("Expired server grants must not resume transfers")
            } catch (_: IllegalArgumentException) {
                // Expected: expired grants fail closed before libtorrent resumes.
            }
            restored.delete(jobId!!)
        } finally {
            restored.close()
        }
    }

    @Test
    fun authorizedTransferIsProfileScopedAndCanBePausedAndRemoved() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        val contentId = "instrumentation-" + java.util.UUID.randomUUID().toString()
        var jobId: String? = null
        try {
            jobId = engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "profile-one",
                    contentId = contentId,
                    displayTitle = "Vivid transfer fixture",
                    magnetUri = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789&dn=VividFixture",
                    explicitlyAuthorizedForOffline = true,
                    releaseId = "release-1080p",
                    authorizationGrant = "instrumentation-test-grant",
                    authorizationExpiresAtEpochMs = System.currentTimeMillis() + 60_000
                )
            )
            assertTrue(engine.snapshots("profile-one").any { it.id == jobId && it.releaseId == "release-1080p" })
            val savedIndex = java.io.File(context.filesDir, "native-transfers/transfers.json").readText()
            assertTrue("Magnet credentials must not be stored in the plaintext index", !savedIndex.contains("magnet:?"))
            val encryptedSource = java.io.File(context.filesDir, "native-transfers/$jobId/source.enc")
            assertTrue("Torrent source must be encrypted at rest", encryptedSource.isFile && encryptedSource.length() > 12)
            assertTrue(engine.snapshots("profile-two").none { it.id == jobId })
            engine.pause(jobId!!)
            assertEquals("paused", engine.snapshots("profile-one").first { it.id == jobId }.status)
            engine.delete(jobId!!)
            assertTrue(engine.snapshots("profile-one").none { it.id == jobId })
        } finally {
            jobId?.let { engine.delete(it) }
            engine.close()
        }
    }

}
