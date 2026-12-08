package com.vividcinema.app.data.download

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentValues
import android.content.Context
import androidx.media3.common.util.UnstableApi
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.provider.DocumentsContract
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext

internal data class AuthorizedDownloadSource(
    val contentId: String, val title: String, val fileName: String, val url: String,
    val allowedHosts: Set<String>, val explicitlyAuthorizedForOffline: Boolean,
    val expiresAtEpochMs: Long? = null, val expectedSha256: String? = null,
    val headers: Map<String, String> = emptyMap(), val destinationTreeUri: String? = null,
    val authorizationGrant: String? = null, val authorizationExpiresAtEpochMs: Long = 0L,
    val profileId: String = "", val releaseId: String = "default",
    val expectedBytes: Long = 0L
)

data class NativeDownloadJob(
    val id: String, val contentId: String, val title: String, val fileName: String,
    val host: String, val status: String, val downloadedBytes: Long, val totalBytes: Long,
    val error: String?, val localUri: String?, val updatedAt: Long,
    val profileId: String = "owner", val releaseId: String = "default"
) {
    val progress: Int get() = if (totalBytes > 0) ((downloadedBytes * 100) / totalBytes).toInt().coerceIn(0, 100) else 0
}

@OptIn(UnstableApi::class)
class NativeDownloadRepository(
    private val context: Context,
    private val authorization: DownloadAuthorizationRepository? = null
) {
    private val db = DownloadDb(context)
    private val secrets = EncryptedDownloadSources(context)
    private val work = WorkManager.getInstance(context)
    private val torrentEngine = NativeTorrentEngineProvider.get(context)
    // Direct-file WorkManager workers use this repository only for storage/auth.
    // Do not create a second Ktor/indexer client for every background worker.
    private val torrentDiscoveryDelegate = lazy { NativeTorrentDiscoveryRepository() }
    private val torrentDiscovery: NativeTorrentDiscoveryRepository
        get() = torrentDiscoveryDelegate.value

    fun close() {
        if (torrentDiscoveryDelegate.isInitialized()) torrentDiscoveryDelegate.value.close()
    }

    internal suspend fun availableOfflineReleases(
        contentId: String,
        profileId: String,
        displayTitle: String,
        isAnime: Boolean = false
    ): OfflineReleaseSearchResult = torrentDiscovery.find(contentId, profileId, displayTitle, isAnime)

    suspend fun enqueueDiscoveredTorrent(contentId: String, profileId: String, releaseId: String, displayTitle: String): String {
        require(profileId.isNotBlank()) { "The local download session is unavailable. Please try again." }
        val result = torrentDiscovery.take(releaseId)
        val magnet = result.magnetUrl?.takeIf { it.startsWith("magnet:?", ignoreCase = true) }
            ?: error("This search result does not contain a usable torrent link. Search again.")
        // libtorrent JNI session creation, crash recovery and magnet submission stay
        // off the WebView/Compose main thread.
        val id = withContext(Dispatchers.IO) {
            armNativeTransferCrashGuard()
            torrentEngine.enqueue(NativeTorrentEngine.AuthorizedTransferSource(
                profileId = profileId,
                contentId = contentId,
                releaseId = releaseId,
                displayTitle = (displayTitle.trim().ifBlank { result.title } + " · " + result.title).take(180),
                magnetUri = magnet,
                explicitlyAuthorizedForOffline = false,
                locallyDiscovered = true
            ))
        }
        try {
            startTorrentService(result.size)
        } catch (error: Exception) {
            withContext(Dispatchers.IO) {
                torrentEngine.pauseWithError(
                    id,
                    error.message ?: "Android could not start background downloading. Keep Vivid open and retry."
                )
            }
        }
        return id
    }

    suspend fun authorizeOffline(contentId: String, profileId: String, releaseId: String): OfflineDownloadGrant =
        (authorization ?: error("This older direct-download path is disabled in this build. Start a native torrent download from the title page."))
            .authorize(contentId, profileId, releaseId)

    suspend fun enqueueAuthorizedTorrent(grant: OfflineDownloadGrant, displayTitle: String? = null): String {
        val current = (authorization ?: error("This older grant-based download path is disabled in this build. Start a native torrent download from the title page.")).revalidate(grant)
        require(current.sourceType == "magnet") { "This provider source is not a torrent release." }
        val id = withContext(Dispatchers.IO) {
            armNativeTransferCrashGuard()
            torrentEngine.enqueue(NativeTorrentEngine.AuthorizedTransferSource(
                profileId = current.profileId,
                contentId = current.contentId,
                releaseId = current.releaseId,
                displayTitle = (displayTitle?.trim()?.takeIf { it.isNotEmpty() } ?: (current.title + " · " + current.quality)).take(180),
                magnetUri = current.sourceUrl,
                explicitlyAuthorizedForOffline = true,
                authorizationGrant = current.grant,
                authorizationExpiresAtEpochMs = current.expiresAtEpochMs
            ))
        }
        try {
            startTorrentService(current.sizeBytes)
        } catch (error: Exception) {
            withContext(Dispatchers.IO) {
                torrentEngine.pauseWithError(
                    id,
                    error.message ?: "Android could not start background downloading. Keep Vivid open and retry."
                )
            }
        }
        return id
    }

    suspend fun enqueueAuthorizedFile(grant: OfflineDownloadGrant, displayTitle: String? = null): String {
        val current = (authorization ?: error("This older grant-based download path is disabled in this build. Start a native torrent download from the title page.")).revalidate(grant)
        require(current.sourceType == "https") { "This provider source is not a direct file." }
        require(current.fileName.isNotBlank()) { "The provider did not supply a download filename." }
        return enqueue(AuthorizedDownloadSource(
            contentId = current.contentId,
            title = (displayTitle?.trim()?.takeIf { it.isNotEmpty() } ?: (current.title + " · " + current.quality)).take(180),
            fileName = current.fileName,
            url = current.sourceUrl,
            allowedHosts = current.allowedHosts,
            explicitlyAuthorizedForOffline = true,
            expiresAtEpochMs = current.sourceExpiresAtEpochMs,
            authorizationGrant = current.grant,
            authorizationExpiresAtEpochMs = current.expiresAtEpochMs,
            profileId = current.profileId,
            releaseId = current.releaseId,
            expectedBytes = current.sizeBytes,
            expectedSha256 = current.expectedSha256
        ))
    }

    fun adaptiveJobs(): List<AdaptiveDownloadSnapshot> = NativeAdaptiveDownloadRuntime.snapshots(context)

    fun pauseAdaptive(id: String, profileId: String) {
        if (adaptiveJobs().none { it.id == id && it.profileId == profileId }) return
        NativeAdaptiveDownloadRuntime.pause(context, id)
    }

    suspend fun resumeAdaptive(id: String, profileId: String) {
        val job = adaptiveJobs().firstOrNull { it.id == id && it.profileId == profileId }
            ?: throw IllegalArgumentException("This adaptive download is no longer available.")
        val renewed = (authorization ?: error("This older grant-based download path is disabled in this build. Start a native torrent download from the title page."))
            .authorize(job.contentId, job.profileId, job.releaseId)
        require(renewed.isValidNow()) { "The provider did not return a current offline permission." }
        val renewedHosts = renewed.allowedHosts.map { it.lowercase() }.toSet()
        val savedHosts = NativeAdaptiveDownloadRuntime.allowedHosts(context, id)
        require(renewed.sourceType in setOf("hls", "dash") &&
            renewed.sourceUrl == job.uri.toString() &&
            renewed.sourceExpiresAtEpochMs > System.currentTimeMillis() &&
            savedHosts.isNotEmpty() && savedHosts == renewedHosts) {
            "The provider's offline source or host policy changed. Remove this item and request a fresh download."
        }
        NativeAdaptiveDownloadRuntime.resume(context, id)
    }

    fun deleteAdaptive(id: String, profileId: String) {
        if (adaptiveJobs().none { it.id == id && it.profileId == profileId }) return
        NativeAdaptiveDownloadRuntime.remove(context, id)
    }

    suspend fun enqueueAuthorizedAdaptive(grant: OfflineDownloadGrant, displayTitle: String? = null): String {
        val current = (authorization ?: error("This older grant-based download path is disabled in this build. Start a native torrent download from the title page.")).revalidate(grant)
        require(current.sourceType == "hls" || current.sourceType == "dash") {
            "This provider source is not an adaptive stream."
        }
        val mime = adaptiveManifestMimeType(current.sourceType)
        return NativeAdaptiveDownloadRuntime.enqueueAuthorized(
            context = context,
            contentId = current.contentId,
            profileId = current.profileId,
            releaseId = current.releaseId,
            title = (displayTitle?.trim()?.takeIf { it.isNotEmpty() } ?: (current.title + " · " + current.quality)).take(180),
            manifestUrl = current.sourceUrl,
            mimeType = mime,
            expectedBytes = current.sizeBytes,
            allowedHosts = current.allowedHosts,
            authorizationReference = current.grant,
            authorizationExpiresAtMs = current.expiresAtEpochMs
        )
    }

    fun restoreTorrentTransfers() {
        // ActivityManager exit-history inspection, queue persistence and all libtorrent
        // recovery work run off the UI thread during app startup.
        Thread({
            // A previous process died while entering libtorrent. Consume the one-shot
            // guard rather than replaying the same native restore on every app/job restart.
            if (NativeTransferCrashGuard.shouldSkipAutomaticRestore(context) {
                    torrentEngine.markInterruptedTransfersForManualRetry()
                }) {
                android.util.Log.e("VividDownloads", "Skipped one automatic native restore after an interrupted transfer start; queue marked resumable")
                return@Thread
            }
            if (!runCatching { torrentEngine.hasActiveTransfers() }.getOrDefault(false)) return@Thread
            armNativeTransferCrashGuard()
            // Kotlin exceptions are reported normally; a native process crash leaves the
            // tokenized guard persisted so the next launch skips restore once.
            val restored = runCatching { torrentEngine.restore() }.onFailure {
                NativeTransferCrashGuard.clear(context)
                android.util.Log.e("VividDownloads", "Background torrent restore failed; app startup remains available", it)
            }.isSuccess
            if (restored && runCatching { torrentEngine.hasActiveTransfers() }.getOrDefault(false)) {
                android.os.Handler(android.os.Looper.getMainLooper()).post {
                    runCatching { startTorrentService() }.onFailure {
                        android.util.Log.e("VividDownloads", "Could not restart download service", it)
                    }
                }
            }
        }, "vivid-download-restore").apply { isDaemon = true; start() }
    }

    private fun armNativeTransferCrashGuard() {
        NativeTransferCrashGuard.prepareForExplicitRetry(context) {
            torrentEngine.markInterruptedTransfersForManualRetry()
        }
        NativeTransferCrashGuard.arm(context)
    }

    fun torrentJobs(profileId: String? = null): List<NativeTorrentEngine.TransferSnapshot> = torrentEngine.snapshots(profileId)

    fun selectTorrentFiles(id: String, profileId: String, selectedIndices: Set<Int>) {
        if (torrentEngine.snapshots(profileId).none { it.id == id }) return
        torrentEngine.selectFiles(id, selectedIndices)
    }

    fun pauseTorrent(id: String, profileId: String) {
        if (torrentEngine.snapshots(profileId).none { it.id == id }) return
        torrentEngine.pause(id)
    }

    suspend fun resumeTorrent(id: String, profileId: String) {
        val transfer = torrentEngine.snapshots(profileId).firstOrNull { it.id == id }
            ?: throw IllegalArgumentException("This download is no longer available.")
        if (transfer.releaseId.startsWith("discovered:")) {
            // Explicit user retry clears any one-shot automatic-restore suppression.
            armNativeTransferCrashGuard()
            torrentEngine.restore()
            torrentEngine.resumeDiscovered(id)
            // Schedule only after the paused record has been made active again;
            // otherwise JobService can start first, see an empty active queue and exit.
            try {
                startTorrentService(transfer.totalBytes.takeIf { it > 0L } ?: transfer.files.sumOf { it.sizeBytes })
            } catch (error: Exception) {
                withContext(Dispatchers.IO) {
                    torrentEngine.pauseWithError(id, error.message ?: "Android could not restart background downloading.")
                }
                throw error
            }
            return
        }
        val renewed = (authorization ?: error("This older grant-based download path is disabled in this build. Start a native torrent download from the title page."))
            .authorize(transfer.contentId, transfer.profileId, transfer.releaseId)
        require(renewed.isValidNow() && renewed.profileId == profileId &&
            renewed.contentId == transfer.contentId && renewed.releaseId == transfer.releaseId &&
            renewed.sourceType == "magnet" &&
            MessageDigest.getInstance("SHA-256").digest(renewed.sourceUrl.toByteArray()).joinToString("") { "%02x".format(it) } == transfer.sourceFingerprint) {
            "The provider's torrent source or permission changed. Remove this item and request a fresh download."
        }
        armNativeTransferCrashGuard()
        torrentEngine.restore()
        torrentEngine.resume(id, renewed.grant, renewed.expiresAtEpochMs)
        try {
            startTorrentService(transfer.totalBytes.takeIf { it > 0L } ?: transfer.files.sumOf { it.sizeBytes })
        } catch (error: Exception) {
            withContext(Dispatchers.IO) {
                torrentEngine.pauseWithError(id, error.message ?: "Android could not restart background downloading.")
            }
            throw error
        }
    }

    fun cancelTorrent(id: String, profileId: String) {
        if (torrentEngine.snapshots(profileId).none { it.id == id }) return
        torrentEngine.cancel(id)
    }
    fun deleteTorrent(id: String, profileId: String) {
        if (torrentEngine.snapshots(profileId).none { it.id == id }) return
        torrentEngine.delete(id)
    }

    private fun startTorrentService(estimatedBytes: Long = -1L) {
        if (Build.VERSION.SDK_INT >= 34) {
            val scheduled = runCatching {
                NativeTorrentTransferJobService.schedule(context, estimatedBytes)
            }.onFailure {
                android.util.Log.w("VividDownloads", "Android threw while scheduling the user-initiated transfer job", it)
            }.getOrDefault(false)
            if (scheduled) {
                android.util.Log.i("VividDownloads", "Scheduled Android user-initiated torrent transfer job")
                return
            }
            android.util.Log.w("VividDownloads", "Android rejected the user-initiated transfer job; trying the foreground-service fallback")
        }
        val intent = Intent(context, NativeTorrentTransferService::class.java)
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (error: Exception) {
            android.util.Log.e("VividDownloads", "Android blocked the foreground-service fallback for a user-started transfer", error)
            throw IllegalStateException(
                "Android could not start background downloading. Keep Vivid open and retry the download.",
                error
            )
        }
    }

    private suspend fun enqueue(source: AuthorizedDownloadSource): String {
        require(source.explicitlyAuthorizedForOffline && !source.authorizationGrant.isNullOrBlank() &&
            source.authorizationExpiresAtEpochMs > System.currentTimeMillis()) {
            "A current server-verified offline permission is required."
        }
        require(source.contentId.isNotBlank() && source.title.isNotBlank() && source.profileId.isNotBlank()) {
            "Download content and profile identity are required."
        }
        require(source.expectedBytes in 0L..10_000_000_000_000L) { "The provider supplied an invalid download size." }
        require(source.expectedSha256 == null || source.expectedSha256.matches(Regex("[a-fA-F0-9]{64}"))) {
            "The provider supplied an invalid file checksum."
        }
        require(source.url.startsWith("https://", true)) { "Only HTTPS download sources are supported." }
        val host = URL(source.url).host.lowercase()
        val allowed = source.allowedHosts.map { it.lowercase() }.toSet()
        require(host in allowed && allowed.isNotEmpty()) { "The download host is not on the source allowlist." }
        require(source.expiresAtEpochMs == null || source.expiresAtEpochMs > System.currentTimeMillis()) { "This download link has expired. Request a fresh authorized source." }
        require(source.headers.keys.all { it.lowercase() in setOf("authorization", "referer", "origin", "user-agent") }) { "The source supplied an unsupported request header." }
        require(source.fileName.isNotBlank() && source.fileName.length <= 180 && !source.fileName.contains('/') && !source.fileName.contains('\\')) { "Invalid download filename." }
        val id = java.util.UUID.randomUUID().toString()
        val resolvedSource = if (source.destinationTreeUri == null) source.copy(destinationTreeUri = destination()?.toString()) else source
        secrets.write(id, resolvedSource)
        db.upsert(NativeDownloadJob(id, source.contentId, source.title, source.fileName, host, "queued", 0, source.expectedBytes, null, null, System.currentTimeMillis(), source.profileId, source.releaseId))
        schedule(id)
        return id
    }

    suspend fun exportTorrentFile(profileId: String, jobId: String, fileIndex: Int): String = withContext(Dispatchers.IO) {
        val transfer = torrentEngine.snapshots(profileId).firstOrNull { it.id == jobId }
            ?: throw IllegalArgumentException("This download is not in the active profile.")
        val media = transfer.files.firstOrNull { it.index == fileIndex && it.selected }
            ?: throw IllegalArgumentException("The selected video file is unavailable.")
        val sourceFile = Uri.parse(media.localUri).path?.let { File(it) }
            ?: throw IllegalStateException("The saved video file could not be located.")
        val stagingRoot = File(context.filesDir, "native-transfers").canonicalFile
        val canonicalSource = sourceFile.canonicalFile
        require(canonicalSource.toPath().startsWith(stagingRoot.toPath()) && canonicalSource.isFile) {
            "The saved video file is outside Vivid's offline storage."
        }
        val tree = destination() ?: return@withContext canonicalSource.toURI().toString()
        val treeUri = tree
        val parent = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri))
        val extension = canonicalSource.extension.lowercase()
        val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: "application/octet-stream"
        val created = DocumentsContract.createDocument(context.contentResolver, parent, mime, canonicalSource.name)
            ?: throw IllegalStateException("The selected folder could not create this file.")
        try {
            context.contentResolver.openOutputStream(created, "w")?.use { output ->
                FileInputStream(canonicalSource).use { input -> input.copyTo(output, 1024 * 1024) }
            } ?: throw IllegalStateException("The selected folder is no longer writable.")
            val copied = context.contentResolver.openInputStream(created)?.use { input ->
                val digest = MessageDigest.getInstance("SHA-256")
                val buffer = ByteArray(128 * 1024)
                var count = 0L
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                    count += read
                }
                count to digest.digest().joinToString("") { "%02x".format(it) }
            } ?: throw IllegalStateException("Vivid could not verify the copied video.")
            val originalHash = sha256File(canonicalSource)
            require(copied.first == canonicalSource.length() && copied.second == originalHash) {
                "The copied video did not pass its integrity check."
            }
            created.toString()
        } catch (error: Exception) {
            runCatching { context.contentResolver.delete(created, null, null) }
            throw error
        }
    }

    fun jobs(profileId: String? = null): List<NativeDownloadJob> =
        db.all().filter { profileId == null || it.profileId == profileId }
    fun setDestination(treeUri: Uri) {
        context.contentResolver.takePersistableUriPermission(treeUri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        context.getSharedPreferences("native-downloads", Context.MODE_PRIVATE).edit().putString("destination_tree", treeUri.toString()).apply()
        jobs().filter { it.status in setOf("queued", "paused", "failed") }.forEach { job ->
            source(job.id)?.let { secrets.write(job.id, it.copy(destinationTreeUri = treeUri.toString())) }
        }
    }
    fun destination(): Uri? = context.getSharedPreferences("native-downloads", Context.MODE_PRIVATE).getString("destination_tree", null)?.let(Uri::parse)
    fun usePrivateStorage() {
        context.getSharedPreferences("native-downloads", Context.MODE_PRIVATE).edit().remove("destination_tree").apply()
        jobs().filter { it.status in setOf("queued", "paused", "failed") }.forEach { job ->
            source(job.id)?.let { secrets.write(job.id, it.copy(destinationTreeUri = null)) }
        }
    }

    fun pause(id: String, profileId: String) {
        val job = db.find(id) ?: return
        if (job.profileId != profileId) return
        work.cancelUniqueWork(workName(id))
        db.updateStatus(id, "paused", null)
    }
    suspend fun resume(id: String, profileId: String) {
        val job = db.find(id) ?: return
        if (job.profileId != profileId || job.status == "completed") return
        val savedSource = source(id) ?: throw IllegalStateException("The saved download source is unavailable.")
        val renewed = (authorization ?: error("This older grant-based download path is disabled in this build. Start a native torrent download from the title page."))
            .authorize(savedSource.contentId, savedSource.profileId, savedSource.releaseId)
        require(renewed.isValidNow()) { "The provider did not return a current offline permission." }
        val renewedHost = runCatching { URL(renewed.sourceUrl).host.lowercase() }.getOrNull()
        require(renewed.sourceType == "https" && renewed.sourceUrl == savedSource.url &&
            renewed.sourceExpiresAtEpochMs > System.currentTimeMillis() &&
            renewedHost != null && renewed.allowedHosts.any { it.equals(renewedHost, true) } &&
            renewed.fileName.isNotBlank()) {
            "The provider's download source or host policy changed. Remove this item and request a fresh download."
        }
        val updatedSource = savedSource.copy(
            fileName = renewed.fileName,
            allowedHosts = renewed.allowedHosts,
            authorizationGrant = renewed.grant,
            authorizationExpiresAtEpochMs = renewed.expiresAtEpochMs,
            expiresAtEpochMs = renewed.sourceExpiresAtEpochMs,
            expectedBytes = renewed.sizeBytes,
            expectedSha256 = renewed.expectedSha256
        )
        secrets.write(id, updatedSource)
        db.upsert(job.copy(fileName = renewed.fileName, host = renewedHost, totalBytes = renewed.sizeBytes, updatedAt = System.currentTimeMillis()))
        db.updateStatus(id, "queued", null)
        schedule(id)
    }
    fun cancel(id: String, profileId: String) {
        val job = db.find(id) ?: return
        if (job.profileId != profileId) return
        work.cancelUniqueWork(workName(id))
        File(context.filesDir, "download-parts/" + id + ".part").delete()
        secrets.delete(id)
        db.updateStatus(id, "cancelled", null)
    }
    fun delete(id: String, profileId: String) {
        val job = db.find(id) ?: return
        if (job.profileId != profileId) return
        work.cancelUniqueWork(workName(id))
        File(context.filesDir, "download-parts/" + id + ".part").delete()
        job?.localUri?.let { saved -> runCatching {
            val uri = Uri.parse(saved)
            if (uri.scheme == "file") File(uri.path.orEmpty()).delete() else context.contentResolver.delete(uri, null, null)
        } }
        secrets.delete(id)
        db.delete(id)
    }
    private fun schedule(id: String) {
        val request = OneTimeWorkRequestBuilder<AuthorizedFileDownloadWorker>()
            .setInputData(Data.Builder().putString(AuthorizedFileDownloadWorker.KEY_JOB_ID, id).build())
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag("vivid-download").build()
        work.enqueueUniqueWork(workName(id), androidx.work.ExistingWorkPolicy.REPLACE, request)
    }
    private fun workName(id: String) = "vivid-download-" + id
    internal fun database() = db
    internal fun source(id: String) = secrets.read(id)
    internal fun part(id: String) = File(context.filesDir, "download-parts/" + id + ".part")

    internal fun complete(id: String, source: AuthorizedDownloadSource, part: File): String {
        val expectedBytes = part.length()
        val expectedHash = sha256File(part)
        val uri = source.destinationTreeUri?.let { tree ->
            val treeUri = Uri.parse(tree)
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri))
            val mime = when (source.fileName.substringAfterLast(".").lowercase()) {
                "mp4" -> "video/mp4"
                "mkv" -> "video/x-matroska"
                "webm" -> "video/webm"
                else -> "application/octet-stream"
            }
            val created = DocumentsContract.createDocument(context.contentResolver, parentUri, mime, source.fileName)
                ?: throw IllegalStateException("Could not create the file in the selected folder.")
            try {
                context.contentResolver.openOutputStream(created, "w")?.use { output ->
                    FileInputStream(part).use { it.copyTo(output, 1024 * 1024) }
                } ?: throw IllegalStateException("The selected folder is no longer writable.")
                val copied = context.contentResolver.openInputStream(created)?.use { input ->
                    val digest = MessageDigest.getInstance("SHA-256")
                    val buffer = ByteArray(128 * 1024)
                    var bytes = 0L
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        digest.update(buffer, 0, count)
                        bytes += count
                    }
                    bytes to digest.digest().joinToString("") { "%02x".format(it) }
                } ?: throw IllegalStateException("Vivid could not verify the copied offline file.")
                require(copied.first == expectedBytes && copied.second == expectedHash) {
                    "The copied offline file did not pass its integrity check."
                }
                created.toString()
            } catch (error: Exception) {
                runCatching { context.contentResolver.delete(created, null, null) }
                throw error
            }
        } ?: run {
            val offlineRoot = File(context.filesDir, "offline").canonicalFile
            val profileDirectory = File(offlineRoot, offlineProfileStorageKey(source.profileId)).canonicalFile
            val jobDirectory = File(profileDirectory, id).canonicalFile
            require(jobDirectory.toPath().startsWith(offlineRoot.toPath()) && jobDirectory != offlineRoot) {
                "The offline download destination is invalid."
            }
            require(jobDirectory.mkdirs() || jobDirectory.isDirectory) {
                "Could not create private offline storage for this download."
            }
            val target = File(jobDirectory, source.fileName).canonicalFile
            require(target.parentFile == jobDirectory) { "Invalid offline filename." }
            if (target.exists() && !target.delete()) throw IllegalStateException("Could not replace the existing offline file.")
            if (!part.renameTo(target)) {
                val temporary = File(jobDirectory, source.fileName + ".tmp")
                try {
                    FileInputStream(part).use { input ->
                        FileOutputStream(temporary).use { output ->
                            input.copyTo(output, 1024 * 1024)
                            output.fd.sync()
                        }
                    }
                    require(temporary.length() == expectedBytes && sha256File(temporary) == expectedHash) {
                        "The copied offline file did not pass its integrity check."
                    }
                    require(temporary.renameTo(target)) { "Could not commit the completed offline file." }
                } finally {
                    temporary.delete()
                }
            }
            require(target.isFile && target.length() == expectedBytes && sha256File(target) == expectedHash) {
                target.delete()
                "The completed offline file did not pass its integrity check."
            }
            target.toURI().toString()
        }
        part.delete()
        secrets.delete(id)
        return uri
    }
}

class AuthorizedFileDownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        const val KEY_JOB_ID = "job_id"
        private const val CHANNEL = "vivid_downloads"
        private const val HTTP_RANGE_NOT_SATISFIABLE = 416
    }
    private val repository = NativeDownloadRepository(context)
    private val db = repository.database()

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val id = inputData.getString(KEY_JOB_ID) ?: return@withContext Result.failure()
        try {
            val source = repository.source(id) ?: return@withContext Result.failure()
            if (source.authorizationGrant.isNullOrBlank() ||
                source.authorizationExpiresAtEpochMs <= System.currentTimeMillis()) {
                db.updateStatus(id, "failed", "Offline permission expired before this transfer started. Resume to request fresh permission.")
                return@withContext Result.failure()
            }
            if (source.expiresAtEpochMs != null && source.expiresAtEpochMs <= System.currentTimeMillis()) {
                db.updateStatus(id, "failed", "The authorized download link expired. Request a fresh source.")
                return@withContext Result.failure()
            }
            val part = repository.part(id).apply { parentFile?.mkdirs() }
            val knownTotal = source.expectedBytes.takeIf { it > 0L } ?: db.find(id)?.totalBytes?.takeIf { it > 0L } ?: 0L
            if (knownTotal > 0L && part.length() == knownTotal && part.length() > 0L) {
                val hashMatches = source.expectedSha256 == null || sha256(part).equals(source.expectedSha256, true)
                if (hashMatches) {
                    val finalUri = repository.complete(id, source, part)
                    db.updateCompleted(id, finalUri, knownTotal)
                    setForeground(createForeground(id, "Download complete: " + source.title, 100))
                    return@withContext Result.success()
                }
                part.delete()
            } else if (knownTotal > 0L && part.length() > knownTotal) {
                part.delete()
            }
            if (source.expectedBytes > 0L) {
                val requiredSpace = source.expectedBytes + 128L * 1024L * 1024L
                if (applicationContext.filesDir.usableSpace < requiredSpace) {
                    db.updateStatus(id, "failed", "There is not enough free device storage for this download.")
                    return@withContext Result.failure()
                }
            }
            val offset = part.length()
            val connection = openAuthorizedConnection(source, offset)
            try {
                val code = connection.responseCode
                if (code == HTTP_RANGE_NOT_SATISFIABLE && offset > 0L) {
                    part.delete()
                    throw java.io.IOException("The partial file no longer matches the source. Restarting from the beginning.")
                }
                if (code == 408 || code == 425 || code == 429 || code in 500..599) {
                    throw java.io.IOException("The download server is temporarily unavailable (HTTP $code).")
                }
                if (code !in 200..299) throw IllegalStateException("Download server returned HTTP " + code + ".")
                val range = if (code == HttpURLConnection.HTTP_PARTIAL) {
                    val header = connection.getHeaderField("Content-Range")
                    requireValidDownloadByteRange(header, offset, connection.contentLengthLong)
                    parseDownloadByteRange(header)
                } else null
                if (source.expectedBytes > 0L && range?.total != null && range.total != source.expectedBytes) {
                    throw IllegalStateException("The provider's file size changed. Request a fresh download source.")
                }
                if (source.expectedBytes > 0L && code == HttpURLConnection.HTTP_OK &&
                    connection.contentLengthLong > 0L && connection.contentLengthLong != source.expectedBytes) {
                    throw IllegalStateException("The provider's file size changed. Request a fresh download source.")
                }
                val append = offset > 0L && code == HttpURLConnection.HTTP_PARTIAL
                if (offset > 0L && !append) part.delete()
                val responseLength = connection.contentLengthLong
                val inferredTotal = if (responseLength >= 0L) (if (append) part.length() else 0L) + responseLength else 0L
                val total = range?.total ?: source.expectedBytes.takeIf { it > 0L } ?: inferredTotal
                db.updateProgress(id, part.length(), total, "downloading")
                setForeground(createForeground(id, "Downloading " + source.title, 0))
                connection.inputStream.use { input ->
                    FileOutputStream(part, append).use { output ->
                        val buffer = ByteArray(128 * 1024)
                        var lastPublish = 0L
                        while (true) {
                            coroutineContext.ensureActive()
                            val count = input.read(buffer)
                            if (count < 0) break
                            output.write(buffer, 0, count)
                            val now = System.currentTimeMillis()
                            if (now - lastPublish > 700) {
                                val bytes = part.length()
                                db.updateProgress(id, bytes, total, "downloading")
                                setForeground(createForeground(id, "Downloading " + source.title, if (total > 0) (bytes * 100 / total).toInt() else 0))
                                lastPublish = now
                            }
                        }
                        output.fd.sync()
                    }
                }
                if (total > 0L && part.length() != total) {
                    throw java.io.IOException("The transfer ended before the provider's expected file size. Vivid will resume it.")
                }
                if (source.expectedSha256 != null && !sha256(part).equals(source.expectedSha256, true)) {
                    part.delete()
                    throw IllegalStateException("Download integrity check failed (SHA-256 mismatch). The partial file was discarded.")
                }
                val completedBytes = part.length()
                val finalUri = repository.complete(id, source, part)
                db.updateCompleted(id, finalUri, completedBytes)
                setForeground(createForeground(id, "Download complete: " + source.title, 100))
            } finally { connection.disconnect() }
            Result.success()
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            // A user cancellation or deletion may have already changed/removed the row.
            // Do not let the WorkManager cancellation callback overwrite that final state.
            val currentJob = db.find(id)
            if (currentJob != null && currentJob.status != "cancelled") {
                db.updateStatus(id, "paused", null)
            }
            throw cancelled
        } catch (error: java.io.IOException) {
            val detail = error.message?.lowercase().orEmpty()
            val storageFull = "no space" in detail || "enospc" in detail
            if (!storageFull && runAttemptCount < 4) {
                db.updateStatus(id, "queued", "Network interrupted. Vivid will retry automatically.")
                Result.retry()
            } else {
                db.updateStatus(id, "failed", error.message ?: "The download could not recover after repeated interruptions.")
                Result.failure()
            }
        } catch (error: Exception) {
            db.updateStatus(id, "failed", error.message ?: "Download failed.")
            Result.failure()
        }
    }

    private fun openAuthorizedConnection(source: AuthorizedDownloadSource, offset: Long): HttpURLConnection {
        var current = URL(source.url)
        val originalHost = current.host.lowercase()
        repeat(6) { hop ->
            require(current.protocol == "https" && current.userInfo == null &&
                current.host.lowercase() in source.allowedHosts.map { it.lowercase() }) {
                "Download redirected outside its HTTPS host allowlist."
            }
            val connection = (current.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false; connectTimeout = 20_000; readTimeout = 30_000
                setRequestProperty("Accept-Encoding", "identity")
                source.headers.forEach { (name, value) ->
                    // Never forward bearer credentials to a different allowlisted host.
                    if (!name.equals("authorization", true) || current.host.equals(originalHost, true)) {
                        setRequestProperty(name, value)
                    }
                }
                if (offset > 0) setRequestProperty("Range", "bytes=" + offset + "-")
            }
            connection.connect()
            if (connection.responseCode in setOf(301, 302, 303, 307, 308)) {
                val location = connection.getHeaderField("Location") ?: throw IllegalStateException("Download redirect had no destination.")
                val next = URL(current, location)
                connection.disconnect()
                current = next
                if (hop == 5) throw IllegalStateException("Too many download redirects.")
            } else return connection
        }
        throw IllegalStateException("Could not establish the authorized download connection.")
    }

    private fun createForeground(id: String, text: String, progress: Int): ForegroundInfo {
        val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "Vivid downloads", NotificationManager.IMPORTANCE_LOW))
        val notification = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download).setContentTitle("Vivid Cinema").setContentText(text)
            .setOngoing(progress < 100).setOnlyAlertOnce(true).setProgress(100, progress, progress == 0).build()
        return ForegroundInfo(id.hashCode(), notification)
    }
    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input -> val buffer = ByteArray(128 * 1024); while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) } }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}

internal class DownloadDb(context: Context) : android.database.sqlite.SQLiteOpenHelper(context, "vivid-downloads.db", null, 2) {
    override fun onCreate(db: android.database.sqlite.SQLiteDatabase) {
        db.execSQL("CREATE TABLE jobs (id TEXT PRIMARY KEY, content_id TEXT NOT NULL, title TEXT NOT NULL, file_name TEXT NOT NULL, host TEXT NOT NULL, status TEXT NOT NULL, downloaded INTEGER NOT NULL, total INTEGER NOT NULL, error TEXT, local_uri TEXT, updated_at INTEGER NOT NULL, profile_id TEXT NOT NULL DEFAULT 'owner', release_id TEXT NOT NULL DEFAULT 'default')")
    }
    override fun onUpgrade(db: android.database.sqlite.SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            db.execSQL("ALTER TABLE jobs ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'owner'")
            db.execSQL("ALTER TABLE jobs ADD COLUMN release_id TEXT NOT NULL DEFAULT 'default'")
        }
    }
    fun upsert(job: NativeDownloadJob) {
        val values = ContentValues().apply {
            put("id", job.id); put("content_id", job.contentId); put("title", job.title); put("file_name", job.fileName)
            put("host", job.host); put("status", job.status); put("downloaded", job.downloadedBytes); put("total", job.totalBytes)
            put("error", job.error); put("local_uri", job.localUri); put("updated_at", job.updatedAt)
            put("profile_id", job.profileId); put("release_id", job.releaseId)
        }
        writableDatabase.insertWithOnConflict("jobs", null, values, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
    }
    fun find(id: String): NativeDownloadJob? = readableDatabase.rawQuery("SELECT * FROM jobs WHERE id=?", arrayOf(id)).use { if (it.moveToFirst()) read(it) else null }
    fun all(): List<NativeDownloadJob> = readableDatabase.rawQuery("SELECT * FROM jobs ORDER BY updated_at DESC", null).use { rows -> buildList { while (rows.moveToNext()) add(read(rows)) } }
    fun updateStatus(id: String, status: String, error: String?) { writableDatabase.execSQL("UPDATE jobs SET status=?, error=?, updated_at=? WHERE id=?", arrayOf<Any?>(status, error, System.currentTimeMillis(), id)) }
    fun updateProgress(id: String, bytes: Long, total: Long, status: String) { writableDatabase.execSQL("UPDATE jobs SET downloaded=?, total=?, status=?, error=NULL, updated_at=? WHERE id=?", arrayOf<Any?>(bytes, total, status, System.currentTimeMillis(), id)) }
    fun updateCompleted(id: String, uri: String, bytes: Long) { writableDatabase.execSQL("UPDATE jobs SET downloaded=?, total=?, status='completed', local_uri=?, error=NULL, updated_at=? WHERE id=?", arrayOf<Any?>(bytes, bytes, uri, System.currentTimeMillis(), id)) }
    fun delete(id: String) { writableDatabase.delete("jobs", "id=?", arrayOf(id)) }
    private fun read(c: android.database.Cursor) = NativeDownloadJob(
        id = c.getString(0), contentId = c.getString(1), title = c.getString(2), fileName = c.getString(3),
        host = c.getString(4), status = c.getString(5), downloadedBytes = c.getLong(6), totalBytes = c.getLong(7),
        error = c.getString(8), localUri = c.getString(9), updatedAt = c.getLong(10),
        profileId = c.getString(11), releaseId = c.getString(12)
    )
}

private class EncryptedDownloadSources(private val context: Context) {
    private val dir get() = File(context.filesDir, "download-source-secrets").apply { mkdirs() }
    fun write(id: String, source: AuthorizedDownloadSource) {
        val json = JSONObject().apply {
            put("contentId", source.contentId); put("title", source.title); put("fileName", source.fileName); put("url", source.url)
            put("allowedHosts", source.allowedHosts.joinToString(",")); put("authorized", source.explicitlyAuthorizedForOffline)
            put("expiresAt", source.expiresAtEpochMs ?: JSONObject.NULL); put("sha256", source.expectedSha256 ?: JSONObject.NULL)
            put("destination", source.destinationTreeUri ?: JSONObject.NULL); put("headers", JSONObject(source.headers))
            put("authorizationGrant", source.authorizationGrant ?: JSONObject.NULL)
            put("authorizationExpiresAt", source.authorizationExpiresAtEpochMs)
            put("profileId", source.profileId); put("releaseId", source.releaseId); put("expectedBytes", source.expectedBytes)
        }.toString().toByteArray()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val encrypted = cipher.doFinal(json)
        FileOutputStream(File(dir, id + ".bin")).use { it.write(cipher.iv); it.write(encrypted); it.fd.sync() }
    }
    fun read(id: String): AuthorizedDownloadSource? = runCatching {
        val bytes = File(dir, id + ".bin").readBytes()
        val iv = bytes.copyOfRange(0, 12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        val json = JSONObject(String(cipher.doFinal(bytes.copyOfRange(12, bytes.size))))
        AuthorizedDownloadSource(json.getString("contentId"), json.getString("title"), json.getString("fileName"), json.getString("url"),
            json.getString("allowedHosts").split(",").filter { it.isNotBlank() }.toSet(), json.getBoolean("authorized"),
            if (json.isNull("expiresAt")) null else json.getLong("expiresAt"),
            if (json.isNull("sha256")) null else json.getString("sha256"),
            json.getJSONObject("headers").let { h -> h.keys().asSequence().associateWith { h.getString(it) } },
            if (json.isNull("destination")) null else json.getString("destination"),
            if (json.isNull("authorizationGrant")) null else json.getString("authorizationGrant"),
            json.optLong("authorizationExpiresAt", 0L),
            json.optString("profileId", "owner").ifBlank { "owner" }, json.optString("releaseId", "default"),
            json.optLong("expectedBytes", 0L))
    }.getOrNull()
    fun delete(id: String) { File(dir, id + ".bin").delete() }
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("vivid_download_source_key", null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder("vivid_download_source_key", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true).build())
        return generator.generateKey()
    }
}


private fun sha256File(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
        val buffer = ByteArray(128 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
        }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}


internal fun offlineProfileStorageKey(profileId: String): String {
    require(profileId.isNotBlank()) { "A Vivid profile is required for private offline storage." }
    return MessageDigest.getInstance("SHA-256")
        .digest(profileId.toByteArray(Charsets.UTF_8))
        .take(16)
        .joinToString("") { "%02x".format(it) }
}


internal data class DownloadByteRange(val start: Long, val end: Long, val total: Long?)

internal fun parseDownloadByteRange(header: String?): DownloadByteRange? {
    val match = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$", RegexOption.IGNORE_CASE)
        .matchEntire(header?.trim() ?: return null) ?: return null
    val start = match.groupValues[1].toLongOrNull() ?: return null
    val end = match.groupValues[2].toLongOrNull() ?: return null
    val total = match.groupValues[3].takeIf { it != "*" }?.toLongOrNull()
    if (end < start || (match.groupValues[3] != "*" && total == null) || (total != null && total <= end)) return null
    return DownloadByteRange(start, end, total)
}

internal fun requireValidDownloadByteRange(header: String?, offset: Long, responseBytes: Long) {
    val range = parseDownloadByteRange(header)
        ?: throw IllegalStateException("The server returned an invalid byte-range header.")
    require(range.start == offset) { "The server returned the wrong byte range for this partial file." }
    if (responseBytes >= 0L) {
        require(range.end - range.start + 1L == responseBytes) {
            "The server returned a byte range with an unexpected length."
        }
    }
}
