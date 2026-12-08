package com.vividcinema.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import android.os.SystemClock
import com.vividcinema.app.data.download.NativeTorrentEngine
import com.vividcinema.app.data.download.NativeTransferCrashGuard
import org.libtorrent4j.TorrentBuilder
import org.libtorrent4j.TorrentInfo
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.io.BufferedReader
import java.io.File
import java.io.IOException
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(AndroidJUnit4::class)
class NativeTorrentEngineTest {
    @Test
    fun interruptedNativeStartGuardSuppressesAllAutomaticRestoreEntrypointsUntilExplicitRetry() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val prefs = context.getSharedPreferences("native-download-recovery", android.content.Context.MODE_PRIVATE)
        NativeTransferCrashGuard.arm(context)
        try {
            assertFalse("A renderer/activity restart in the same app process must not trip the process-death guard",
                NativeTransferCrashGuard.shouldSkipAutomaticRestore(context) {} {})
            NativeTransferCrashGuard.clear(context)
            prefs.edit()
                .putBoolean("native_transfer_start_guard", true)
                .putString("native_transfer_start_guard_token", "instrumentation-crash-token")
                .putInt("native_transfer_start_guard_pid", android.os.Process.myPid() + 1)
                .commit()

            assertTrue("The first automatic restore must consume the interrupted-start marker",
                NativeTransferCrashGuard.shouldSkipAutomaticRestore(context) {})
            assertTrue("A second automatic entry point in the same process must also skip",
                NativeTransferCrashGuard.shouldSkipAutomaticRestore(context) {})

            assertTrue("Explicit retry preparation must consume the interrupted-start state",
                NativeTransferCrashGuard.prepareForExplicitRetry(context) {})
            NativeTransferCrashGuard.arm(context)
        } finally {
            NativeTransferCrashGuard.clear(context)
        }
    }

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
    fun interruptedNativeStartLeavesTransferWithAnExplicitResumeAction() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        val contentId = "interrupted-" + UUID.randomUUID().toString()
        var jobId: String? = null
        try {
            jobId = engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "profile-interrupted",
                    contentId = contentId,
                    releaseId = "discovered:interrupted-fixture",
                    displayTitle = "Interrupted startup fixture",
                    magnetUri = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789&dn=InterruptedFixture",
                    explicitlyAuthorizedForOffline = false,
                    locallyDiscovered = true
                )
            )
            engine.markInterruptedTransfersForManualRetry()
            val snapshot = engine.snapshots("profile-interrupted").first { it.id == jobId }
            assertEquals("paused", snapshot.status)
            assertTrue(snapshot.error.orEmpty().contains("Tap Resume"))
        } finally {
            jobId?.let { engine.delete(it) }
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

    @Test(timeout = 90000)
    fun seededWebSeedFixtureDownloadsRealPayloadAndIgnoresNonVideoFiles() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val fixtureName = "vivid-fixture-" + UUID.randomUUID().toString().take(8)
        val fixtureDirectory = File(context.cacheDir, fixtureName).apply { mkdirs() }
        val payload = ByteArray(512 * 1024) { (it % 251).toByte() }
        File(fixtureDirectory, "movie.mp4").writeBytes(payload)
        File(fixtureDirectory, "poster.jpg").writeBytes(ByteArray(16 * 1024) { (it % 127).toByte() })
        File(fixtureDirectory, "notes.nfo").writeText("synthetic Vivid offline fixture")
        val server = LocalTorrentFixtureServer(context.cacheDir)
        val engine = NativeTorrentEngine(context)
        var jobId: String? = null
        try {
            val generated = TorrentBuilder()
                .path(fixtureDirectory)
                .pieceSize(16 * 1024)
                .addUrlSeed(server.baseUrl + "/")
                .generate()
            val torrentBytes = generated.entry().bencode()
            server.torrentBytes = torrentBytes
            val infoHash = TorrentInfo(torrentBytes).infoHash().toHex()
            val exactSource = URLEncoder.encode(server.baseUrl + "/fixture.torrent", "UTF-8")
            val magnet = "magnet:?xt=urn:btih:$infoHash&dn=$fixtureName&xs=$exactSource"

            jobId = engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "profile-seeded-fixture",
                    contentId = "seeded-fixture-" + UUID.randomUUID().toString(),
                    releaseId = "fixture-1080p",
                    displayTitle = "Seeded local fixture",
                    magnetUri = magnet,
                    explicitlyAuthorizedForOffline = true,
                    authorizationGrant = "instrumentation-fixture-grant",
                    authorizationExpiresAtEpochMs = System.currentTimeMillis() + 120_000
                )
            )

            val deadline = SystemClock.elapsedRealtime() + 60_000
            var completed: NativeTorrentEngine.TransferSnapshot? = null
            while (SystemClock.elapsedRealtime() < deadline) {
                val current = engine.snapshots("profile-seeded-fixture").firstOrNull { it.id == jobId }
                if (current?.status == "completed") {
                    completed = current
                    break
                }
                if (current?.status == "failed") fail("Seeded torrent failed: " + current.error)
                SystemClock.sleep(250)
            }
            assertNotNull("The seeded fixture should complete before the timeout", completed)
            val video = completed!!.files.firstOrNull { it.name.endsWith(".mp4", ignoreCase = true) }
            assertNotNull("The MP4 fixture should be discovered", video)
            assertTrue("The video file should be selected", video!!.selected)
            assertEquals(payload.size.toLong(), video.downloadedBytes)
            val downloadedFile = File(URI(video.localUri))
            assertTrue("The completed torrent payload should exist in private storage", downloadedFile.isFile)
            assertArrayEquals(payload, downloadedFile.readBytes())
            val nonVideoFiles = completed.files.filterNot { it.isVideo }
            assertTrue("Season-pack extras must remain unselected", nonVideoFiles.all { !it.selected && it.downloadedBytes == 0L })
        } finally {
            jobId?.let { engine.delete(it) }
            engine.close()
            server.close()
            fixtureDirectory.deleteRecursively()
        }
    }

    @Test(timeout = 20000)
    fun systemStoppedTransferIsReattachedWhenTheUserInitiatedJobRestarts() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        val contentId = "system-stop-" + UUID.randomUUID().toString()
        var jobId: String? = null
        try {
            jobId = engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "profile-system-stop",
                    contentId = contentId,
                    releaseId = "system-stop-fixture",
                    displayTitle = "System stop recovery fixture",
                    magnetUri = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789&dn=SystemStopFixture",
                    explicitlyAuthorizedForOffline = true,
                    authorizationGrant = "instrumentation-system-stop-grant",
                    authorizationExpiresAtEpochMs = System.currentTimeMillis() + 60_000
                )
            )
            val deadline = SystemClock.elapsedRealtime() + 5_000
            while (SystemClock.elapsedRealtime() < deadline) {
                val current = engine.snapshots("profile-system-stop").firstOrNull { it.id == jobId }
                if (current?.status == "preparing" || current?.status == "downloading") break
                SystemClock.sleep(50)
            }

            engine.pauseAllForSystemStop()
            assertEquals("queued", engine.snapshots("profile-system-stop").first { it.id == jobId }.status)

            // JobService calls restore() when JobScheduler starts the job again.
            // It must resume an already-attached handle instead of leaving it paused.
            engine.restore()
            val resumed = engine.snapshots("profile-system-stop").first { it.id == jobId }
            assertTrue(
                "A system-rescheduled transfer must leave queued/paused state: ${resumed.status}",
                resumed.status in setOf("preparing", "verifying", "downloading")
            )
        } finally {
            jobId?.let { engine.delete(it) }
            engine.close()
        }
    }

    @Test
    fun identicalMagnetReusesOneTransferAndRefreshesReleaseMetadata() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        val contentId = "dedupe-" + UUID.randomUUID().toString()
        val base = NativeTorrentEngine.AuthorizedTransferSource(
            profileId = "profile-dedupe",
            contentId = contentId,
            releaseId = "release-old",
            displayTitle = "Old release label",
            magnetUri = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789&dn=SamePayload",
            explicitlyAuthorizedForOffline = true,
            authorizationGrant = "instrumentation-dedupe-grant",
            authorizationExpiresAtEpochMs = System.currentTimeMillis() + 60_000
        )
        try {
            val firstId = engine.enqueue(base)
            val secondId = engine.enqueue(base.copy(releaseId = "release-current", displayTitle = "Current release label"))
            assertEquals(firstId, secondId)
            val snapshots = engine.snapshots("profile-dedupe")
            assertEquals(1, snapshots.count { it.id == firstId })
            assertEquals("release-current", snapshots.first { it.id == firstId }.releaseId)
            assertEquals("Current release label", snapshots.first { it.id == firstId }.title)
            engine.delete(firstId)
        } finally {
            engine.close()
        }
    }

    @Test(timeout = 15000)
    fun immediateJobRestoreDoesNotSubmitAnAlreadyPendingMagnetTwice() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        val contentId = "pending-add-" + UUID.randomUUID().toString()
        var jobId: String? = null
        try {
            jobId = engine.enqueue(
                NativeTorrentEngine.AuthorizedTransferSource(
                    profileId = "profile-pending-add",
                    contentId = contentId,
                    releaseId = "pending-add-release",
                    displayTitle = "Pending add fixture",
                    magnetUri = "magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01&dn=PendingAddFixture",
                    explicitlyAuthorizedForOffline = true,
                    authorizationGrant = "instrumentation-pending-add-grant",
                    authorizationExpiresAtEpochMs = System.currentTimeMillis() + 60_000
                )
            )

            // Android 14+ starts JobService immediately after enqueue. Its restore
            // must not enqueue a second magnet before the first AddTorrentAlert arrives.
            engine.restore()
            SystemClock.sleep(2_000L)
            val current = engine.snapshots("profile-pending-add").first { it.id == jobId }
            assertTrue(
                "The pending transfer must remain recoverable rather than fail from a duplicate add: ${current.error}",
                current.status in setOf("queued", "preparing", "verifying", "downloading")
            )
        } finally {
            jobId?.let { engine.delete(it) }
            engine.close()
        }
    }

    @Test(timeout = 15000)
    fun selectingPausedIdenticalReleaseAgainResumesTheExistingTransfer() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = NativeTorrentEngine(context)
        val contentId = "retry-" + UUID.randomUUID().toString()
        val source = NativeTorrentEngine.AuthorizedTransferSource(
            profileId = "profile-retry",
            contentId = contentId,
            releaseId = "release-1080p",
            displayTitle = "Retry fixture",
            magnetUri = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=RetryFixture",
            explicitlyAuthorizedForOffline = true,
            authorizationGrant = "instrumentation-retry-grant",
            authorizationExpiresAtEpochMs = System.currentTimeMillis() + 60_000
        )
        var jobId: String? = null
        try {
            jobId = engine.enqueue(source)
            val deadline = SystemClock.elapsedRealtime() + 5_000
            while (SystemClock.elapsedRealtime() < deadline) {
                val current = engine.snapshots("profile-retry").firstOrNull { it.id == jobId }
                if (current != null && current.status in setOf("preparing", "verifying", "downloading")) break
                SystemClock.sleep(50)
            }
            assertTrue(
                "The initial magnet must be attached before simulating an interrupted transfer",
                engine.snapshots("profile-retry").first { it.id == jobId }.status in setOf("preparing", "verifying", "downloading")
            )

            engine.markInterruptedTransfersForManualRetry()
            assertEquals("paused", engine.snapshots("profile-retry").first { it.id == jobId }.status)

            val retriedId = engine.enqueue(source.copy(
                releaseId = "release-1080p-reselected",
                displayTitle = "Retry fixture selected again"
            ))
            assertEquals("The same info-hash must reuse its existing transfer row", jobId, retriedId)
            val retried = engine.snapshots("profile-retry").first { it.id == jobId }
            assertTrue(
                "Selecting a paused release again must reactivate it, not leave it idle: ${retried.status}",
                retried.status in setOf("queued", "preparing", "verifying", "downloading")
            )
            assertEquals("release-1080p-reselected", retried.releaseId)
        } finally {
            jobId?.let { engine.delete(it) }
            engine.close()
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

private class LocalTorrentFixtureServer(private val contentRoot: File) : AutoCloseable {
    private val server = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
    private val running = AtomicBoolean(true)
    @Volatile var torrentBytes: ByteArray = ByteArray(0)
    val baseUrl: String get() = "http://127.0.0.1:${server.localPort}"
    private val acceptThread = Thread {
        while (running.get()) {
            try {
                val socket = server.accept()
                Thread { serve(socket) }.apply { isDaemon = true; start() }
            } catch (_: IOException) {
                if (running.get()) throw RuntimeException("Local torrent fixture server failed.")
            }
        }
    }.apply { isDaemon = true; start() }

    private fun serve(socket: Socket) {
        try {
            socket.use { client ->
                val reader = BufferedReader(InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII))
                val requestLine = reader.readLine() ?: return
                val headers = mutableMapOf<String, String>()
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    val separator = line.indexOf(':')
                    if (separator > 0) headers[line.substring(0, separator).trim().lowercase()] = line.substring(separator + 1).trim()
                }
                val requestParts = requestLine.split(' ')
                val method = requestParts.firstOrNull().orEmpty()
                val path = URLDecoder.decode(requestParts.getOrNull(1).orEmpty().substringBefore('?'), "UTF-8")
                val body = if (path == "/fixture.torrent") {
                    torrentBytes
                } else {
                    val root = contentRoot.canonicalFile
                    val file = File(root, path.removePrefix("/")).canonicalFile
                    if (file.toPath().startsWith(root.toPath()) && file.isFile) file.readBytes() else null
                }
                val output = client.getOutputStream()
                if (body == null) {
                    output.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
                    output.flush()
                    return
                }
                var start = 0
                var end = body.lastIndex
                var status = "200 OK"
                var contentRange = ""
                val rangeHeader = headers["range"]
                if (rangeHeader != null) {
                    val match = Regex("bytes=(\\d+)-(\\d*)").matchEntire(rangeHeader)
                    if (match != null) {
                        start = match.groupValues[1].toIntOrNull() ?: 0
                        end = match.groupValues[2].takeIf { it.isNotBlank() }?.toIntOrNull() ?: body.lastIndex
                        if (start >= body.size) {
                            output.write("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */${body.size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray(StandardCharsets.US_ASCII))
                            output.flush()
                            return
                        }
                        end = end.coerceAtMost(body.lastIndex)
                        status = "206 Partial Content"
                        contentRange = "Content-Range: bytes $start-$end/${body.size}\r\n"
                    }
                }
                val length = (end - start + 1).coerceAtLeast(0)
                val contentType = if (path == "/fixture.torrent") "application/x-bittorrent" else "application/octet-stream"
                val responseHeaders = "HTTP/1.1 $status\r\nContent-Type: $contentType\r\nContent-Length: $length\r\nAccept-Ranges: bytes\r\n${contentRange}Connection: close\r\n\r\n"
                output.write(responseHeaders.toByteArray(StandardCharsets.US_ASCII))
                if (method != "HEAD" && length > 0) output.write(body, start, length)
                output.flush()
            }
        } catch (_: Exception) {
            // A client may close a web-seed request after it has enough data.
        }
    }

    override fun close() {
        running.set(false)
        runCatching { server.close() }
        runCatching { acceptThread.join(1000) }
    }
}
