package com.vividcinema.app.data.download

import android.content.Context
import android.util.Log
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONArray
import org.json.JSONObject
import org.libtorrent4j.AlertListener
import org.libtorrent4j.AddTorrentParams
import org.libtorrent4j.FileStorage
import org.libtorrent4j.LibTorrent
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import org.libtorrent4j.TorrentStatus
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.alerts.AddTorrentAlert
import org.libtorrent4j.alerts.Alert
import org.libtorrent4j.alerts.AlertType
import org.libtorrent4j.alerts.MetadataReceivedAlert
import org.libtorrent4j.alerts.SaveResumeDataAlert
import org.libtorrent4j.alerts.TorrentFinishedAlert
import org.libtorrent4j.alerts.TorrentAlert
import org.libtorrent4j.swig.torrent_flags_t
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.net.URLEncoder
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Native transfer runtime. Search/discovery lives in NativeTorrentDiscoveryRepository;
 * this class receives only the release the user selected and validates its magnet
 * before handing it to libtorrent. Device-local search does not require a Vivid
 * account or profile.
 *
 * Torrent data is staged in app-private storage because libtorrent needs random
 * access. SAF is an export destination handled after the selected media files finish.
 */
class NativeTorrentEngine(context: Context) : AutoCloseable {
    // Serialize every operation that touches a libtorrent handle on this engine's
    // monitor. The alert listener, transfer monitor and Compose screen otherwise
    // call SWIG/JNI handles from different threads while downloads are being added,
    // paused, removed or refreshed.
    internal data class AuthorizedTransferSource(
        val profileId: String,
        val contentId: String,
        val releaseId: String = "default",
        val displayTitle: String,
        val magnetUri: String,
        val explicitlyAuthorizedForOffline: Boolean,
        val authorizationGrant: String? = null,
        val authorizationExpiresAtEpochMs: Long = 0L,
        val selectedFileIndices: Set<Int>? = null,
        val locallyDiscovered: Boolean = false
    )

    data class FileSnapshot(
        val index: Int,
        val name: String,
        val sizeBytes: Long,
        val downloadedBytes: Long,
        val isVideo: Boolean,
        val selected: Boolean,
        val localUri: String
    )

    data class TransferSnapshot(
        val id: String,
        val profileId: String,
        val contentId: String,
        val releaseId: String,
        val title: String,
        val sourceFingerprint: String,
        val status: String,
        val downloadedBytes: Long,
        val totalBytes: Long,
        val downloadBytesPerSecond: Long,
        val files: List<FileSnapshot>,
        val error: String?,
        val connectedPeers: Int = 0,
        val seedCount: Int = 0
    ) {
        val progress: Int
            get() = if (totalBytes > 0) ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100) else 0
    }

    private data class TransferRecord(
        val id: String,
        val profileId: String,
        val contentId: String,
        var releaseId: String,
        var title: String,
        val magnetUri: String,
        val directory: File,
        var status: String = "queued",
        var downloadedBytes: Long = 0,
        var totalBytes: Long = 0,
        var error: String? = null,
        var selectedIndices: Set<Int>? = null,
        var handle: TorrentHandle? = null,
        // True between SessionManager.download() submission and AddTorrentAlert.
        // JobService restore must not submit the same magnet a second time in this window.
        var addPending: Boolean = false,
        var lastResumeRequestAt: Long = 0
    )

    private val appContext = context.applicationContext
    private val root = File(appContext.filesDir, "native-transfers").apply { mkdirs() }.canonicalFile
    private val indexFile = File(root, "transfers.json")
    // Construct the JNI-backed session only when a background transfer operation
    // first starts it; repository creation happens on the Activity main thread.
    private val session by lazy(LazyThreadSafetyMode.SYNCHRONIZED) { SessionManager() }
    private val lock = Any()
    private val records = linkedMapOf<String, TransferRecord>()
    @Volatile private var started = false
    @Volatile private var closing = false

    private val lifecycleListener = object : AlertListener {
        override fun types(): IntArray = intArrayOf(
            AlertType.ADD_TORRENT.swig(),
            AlertType.METADATA_RECEIVED.swig(),
            AlertType.METADATA_FAILED.swig(),
            AlertType.TORRENT_ERROR.swig(),
            AlertType.FILE_ERROR.swig(),
            AlertType.TRACKER_ERROR.swig(),
            AlertType.HASH_FAILED.swig(),
            AlertType.LISTEN_FAILED.swig(),
            AlertType.LISTEN_SUCCEEDED.swig(),
            AlertType.DHT_ERROR.swig(),
            AlertType.SESSION_ERROR.swig(),
            AlertType.STATE_CHANGED.swig(),
            AlertType.TORRENT_FINISHED.swig(),
            AlertType.SAVE_RESUME_DATA.swig()
        )

        override fun alert(alert: Alert<*>) {
            // libtorrent invokes this callback on its alert thread. Never allow an
            // unexpected JNI/native exception to escape the callback and terminate the process.
            // The UI, JobService and transfer monitor also read/write TorrentHandle objects through JNI.
            // Serialize callback work on the engine monitor, the same monitor used by
            // the public @Synchronized engine methods, so two Vivid threads never
            // enter SWIG handles concurrently.
            synchronized(this@NativeTorrentEngine) {
                if (closing) return
                try {
                    when (alert) {
                        is AddTorrentAlert -> onTorrentAdded(alert)
                        is MetadataReceivedAlert -> onMetadataReceived(alert.handle())
                        is TorrentFinishedAlert -> onTorrentFinished(alert.handle())
                        is SaveResumeDataAlert -> onResumeDataSaved(alert)
                        else -> onDiagnosticAlert(alert)
                    }
                } catch (error: Throwable) {
                    Log.e("VividTorrent", "Unhandled libtorrent alert callback failure: ${alert.javaClass.simpleName}", error)
                    val handle = runCatching { (alert as? TorrentAlert<*>)?.handle() }.getOrNull()
                    if (handle != null) {
                        runCatching {
                            val record = findRecord(handle) ?: return@runCatching
                            synchronized(lock) {
                                record.error = error.message ?: "The transfer engine encountered an unexpected error."
                                if (record.status !in setOf("completed", "paused", "cancelled")) record.status = "failed"
                                persistIndexLocked()
                            }
                        }
                    }
                }
            }
        }
    }

    init {
        loadIndex()
    }

    fun engineVersion(): String = LibTorrent.libtorrent4jVersion()

    fun isStarted(): Boolean = started

    @Synchronized
    fun start() {
        if (closing || started) return
        Log.i("VividTorrent", "Starting libtorrent session")
        var listenerRegistered = false
        var startAttempted = false
        try {
            session.addListener(lifecycleListener)
            listenerRegistered = true
            startAttempted = true
            session.start()
            // Conservative connection limits keep battery, RAM and radio usage bounded
            // on entry-level Android hardware while allowing multiple releases to queue.
            session.maxConnections(80)
            session.maxActiveDownloads(2)
            session.maxPeers(100)
            started = true
            Log.i("VividTorrent", "Libtorrent session started")
        } catch (error: Throwable) {
            // Do not leave a half-started SessionManager/listener behind. A later
            // explicit retry must begin from a clean session state.
            if (startAttempted) runCatching { session.stop() }
            if (listenerRegistered) runCatching { session.removeListener(lifecycleListener) }
            started = false
            Log.e("VividTorrent", "Libtorrent session startup failed", error)
            throw error
        }
    }

    /**
     * Reattaches persisted transfers after process recreation. Resume data contains
     * the verified piece map and torrent metadata; if it is not available yet,
     * the saved magnet is re-added and metadata discovery continues.
     */
    @Synchronized
    fun restore() {
        if (closing) return
        // This method can be called by Activity startup and by the transfer job.
        // Reconcile on every call, but never add a second libtorrent handle for a
        // transfer that is already attached to this process.
        val pending = synchronized(lock) {
            records.values.filter {
                it.status in setOf("queued", "downloading", "preparing", "verifying") &&
                    !it.addPending && (it.handle == null || !it.handle!!.isValid)
            }.toList()
        }
        val alreadyAttached = synchronized(lock) {
            records.values.filter { it.status == "queued" && it.handle?.isValid == true }.toList()
        }
        alreadyAttached.forEach { record ->
            runCatching {
                record.handle?.takeIf { it.isValid }?.resume()
                synchronized(lock) {
                    if (record.status == "queued") record.status = "preparing"
                    record.error = null
                    persistIndexLocked()
                }
            }.onFailure { error ->
                synchronized(lock) {
                    record.status = "failed"
                    record.error = error.message ?: "The queued transfer could not be resumed."
                    persistIndexLocked()
                }
            }
        }
        if (pending.isEmpty()) return
        try {
            start()
        } catch (error: Throwable) {
            synchronized(lock) {
                pending.forEach { record ->
                    record.addPending = false
                    record.status = "failed"
                    record.error = error.message ?: "The native transfer engine could not be restored."
                }
                persistIndexLocked()
            }
            throw error
        }
        pending.forEach { record ->
            runCatching {
                // A concurrent restore/enqueue may have attached the record while
                // this batch was being prepared. Check again before adding it.
                val existing = synchronized(lock) { record.handle?.takeIf { it.isValid } }
                if (existing != null) {
                    existing.resume()
                    return@runCatching
                }
                // Set the persisted state before posting the asynchronous add: the
                // AddTorrentAlert may arrive immediately on the session alert thread.
                val shouldSubmit = synchronized(lock) {
                    if (record.addPending) {
                        false
                    } else {
                        record.addPending = true
                        record.status = "verifying"
                        record.error = null
                        persistIndexLocked()
                        true
                    }
                }
                if (!shouldSubmit) return@runCatching
                // Re-add the original magnet after process death. libtorrent
                // reacquires its metadata and rechecks existing pieces in this same
                // private directory. This avoids persisting a second, potentially
                // incomplete .torrent representation alongside the magnet identity.
                File(record.directory, "metadata.torrent.enc").delete()
                session.download(addFallbackTrackers(record.magnetUri), record.directory, torrent_flags_t())
            }.onFailure { error ->
                synchronized(lock) {
                    record.addPending = false
                    record.status = "failed"
                    record.error = error.message ?: "The saved download could not be restored."
                    persistIndexLocked()
                }
            }
        }
    }

    @Synchronized
    internal fun enqueue(source: AuthorizedTransferSource): String {
        check(!closing) { "The download engine is shutting down. Try again in a moment." }
        require(source.locallyDiscovered || (source.explicitlyAuthorizedForOffline && !source.authorizationGrant.isNullOrBlank() &&
            source.authorizationExpiresAtEpochMs > System.currentTimeMillis())) {
            "A current server-verified offline permission is required."
        }
        require(source.profileId.isNotBlank() && source.contentId.isNotBlank() && source.displayTitle.isNotBlank()) {
            "Download profile or title information is incomplete."
        }
        require(source.magnetUri.startsWith("magnet:?", ignoreCase = true)) {
            "The authorized provider returned an unsupported transfer source."
        }
        // libtorrent de-duplicates identical info-hashes inside one session. Keep the
        // same profile/content/magnet identity so a second label for identical bytes
        // reuses the existing transfer instead of creating an orphan record.
        val id = sha256(source.profileId + "|" + source.contentId + "|" + source.magnetUri).take(32)
        val existing = synchronized(lock) {
            records[id]?.also { record ->
                require(record.status != "cancelled") {
                    "Delete the cancelled transfer before requesting it again."
                }
                // Identical magnet payloads share one libtorrent handle. Keep the
                // visible release metadata aligned with the latest verified request.
                record.releaseId = source.releaseId
                record.title = source.displayTitle
                persistIndexLocked()
            }
        }
        if (existing != null) {
            // Selecting the same release again is an explicit retry. A paused or
            // failed record must be reattached/resumed instead of returning an idle row.
            if (existing.status == "paused" || existing.status == "failed") {
                if (source.locallyDiscovered) {
                    resumeDiscovered(id)
                } else {
                    resume(id, checkNotNull(source.authorizationGrant), source.authorizationExpiresAtEpochMs)
                }
            }
            return id
        }
        synchronized(lock) {
            val directory = File(root, id).canonicalFile
            require(directory.toPath().startsWith(root.toPath()) && directory != root) {
                "Invalid download destination."
            }
            require(directory.mkdirs() || directory.isDirectory) {
                "Vivid could not prepare device storage for this download."
            }
            writeEncrypted(File(directory, "source.enc"), source.magnetUri.toByteArray(Charsets.UTF_8))
            records[id] = TransferRecord(
                id = id,
                profileId = source.profileId,
                contentId = source.contentId,
                releaseId = source.releaseId,
                title = source.displayTitle,
                magnetUri = source.magnetUri,
                directory = directory,
                selectedIndices = source.selectedFileIndices
            )
            persistIndexLocked()
        }
        Log.i("VividTorrent", "Preparing transfer $id (${source.releaseId})")
        try {
            start()
            // Mark the asynchronous add before handing it to libtorrent. The Android
            // user-initiated JobService may call restore() immediately after enqueue.
            synchronized(lock) {
                records[id]?.let { record ->
                    if (record.status == "queued") record.status = "preparing"
                    record.addPending = true
                    persistIndexLocked()
                }
            }
            Log.i("VividTorrent", "Submitting magnet to libtorrent for transfer $id")
            session.download(addFallbackTrackers(source.magnetUri), File(root, id), torrent_flags_t())
            Log.i("VividTorrent", "Magnet accepted by libtorrent for transfer $id")
        } catch (error: Throwable) {
            synchronized(lock) {
                records[id]?.apply {
                    addPending = false
                    status = "failed"
                    this.error = error.message ?: "The download could not be started."
                }
                persistIndexLocked()
            }
            throw error
        }
        return id
    }

    @Synchronized
    fun snapshots(profileId: String? = null): List<TransferSnapshot> {
        if (closing) return emptyList()
        val current = synchronized(lock) {
            records.values.filter { profileId == null || it.profileId == profileId }.toList()
        }
        val now = System.currentTimeMillis()
        return current.map { record ->
            // A handle can be invalidated by cancellation, restore, or a late libtorrent
            // alert while the screen/service is refreshing. Keep every JNI access inside
            // a failure boundary: an ordinary stale-handle exception must not kill the
            // Android process from the transfer monitor's HandlerThread.
            val rawHandle = synchronized(lock) { record.handle }
            val handle = rawHandle?.let { candidate ->
                runCatching { candidate.takeIf { it.isValid } }
                    .onFailure { Log.w("VividTorrent", "Could not validate torrent handle for ${record.id}", it) }
                    .getOrNull()
            }

            val statusSnapshot = handle?.let {
                runCatching { it.status(true) }
                    .onFailure { error -> Log.w("VividTorrent", "Could not read torrent status for ${record.id}; keeping the last saved state", error) }
                    .getOrNull()
            }
            if (handle != null && statusSnapshot != null) {
                synchronized(lock) {
                    record.downloadedBytes = statusSnapshot.totalWantedDone()
                    record.totalBytes = statusSnapshot.totalWanted()
                    if (statusSnapshot.isFinished() || statusSnapshot.isSeeding()) record.status = "completed"
                    else if (record.status !in setOf("paused", "failed", "cancelled")) {
                        record.status = when (statusSnapshot.state()) {
                            TorrentStatus.State.DOWNLOADING_METADATA -> "preparing"
                            TorrentStatus.State.CHECKING_FILES, TorrentStatus.State.CHECKING_RESUME_DATA -> "verifying"
                            else -> "downloading"
                        }
                    }
                    if (now - record.lastResumeRequestAt >= RESUME_SAVE_INTERVAL_MS &&
                        record.status !in setOf("completed", "paused")) {
                        record.lastResumeRequestAt = now
                        handle.saveResumeData(TorrentHandle.SAVE_INFO_DICT)
                    }
                    persistIndexLocked()
                }
            }

            val files = runCatching {
                val info = handle?.torrentFile()
                if (info == null || !info.isValid) emptyList()
                else {
                    val storage = info.files()
                    val progress = handle.fileProgress()
                    (0 until storage.numFiles()).map { index ->
                        val relativePath = safeDisplayPath(storage.filePath(index))
                        val localFile = File(record.directory, storage.filePath(index)).canonicalFile
                        val safeLocalFile = localFile.takeIf {
                            it.toPath().startsWith(record.directory.canonicalFile.toPath())
                        }
                        FileSnapshot(
                            index = index,
                            name = relativePath,
                            sizeBytes = storage.fileSize(index),
                            downloadedBytes = progress.getOrElse(index) { 0L },
                            isVideo = storage.fileName(index).substringAfterLast('.', "").lowercase() in VIDEO_EXTENSIONS,
                            selected = record.selectedIndices?.contains(index) ?: false,
                            localUri = safeLocalFile?.toURI()?.toString().orEmpty()
                        )
                    }
                }
            }.onFailure {
                Log.w("VividTorrent", "Could not read torrent file list for ${record.id}", it)
            }.getOrDefault(emptyList())

            val rate = statusSnapshot?.downloadPayloadRate()?.toLong() ?: 0L

            val saved = synchronized(lock) {
                TransferSnapshot(
                    id = record.id,
                    profileId = record.profileId,
                    contentId = record.contentId,
                    releaseId = record.releaseId,
                    title = record.title,
                    sourceFingerprint = sha256(record.magnetUri),
                    status = record.status,
                    downloadedBytes = record.downloadedBytes,
                    totalBytes = record.totalBytes,
                    downloadBytesPerSecond = rate,
                    files = files,
                    error = record.error,
                    connectedPeers = statusSnapshot?.numPeers() ?: 0,
                    seedCount = statusSnapshot?.numSeeds() ?: 0
                )
            }
            saved
        }.sortedByDescending { it.id }
    }

    @Synchronized
    fun selectFiles(id: String, selectedIndices: Set<Int>) {
        check(!closing) { "The download engine is shutting down. Try again in a moment." }
        require(selectedIndices.isNotEmpty()) { "Choose at least one video file." }
        val record = synchronized(lock) { records[id] } ?: throw IllegalArgumentException("This download is no longer available.")
        val handle = record.handle?.takeIf { it.isValid }
            ?: throw IllegalStateException("Wait until Vivid has finished checking the release files.")
        val info = handle.torrentFile()
        require(info != null && info.isValid) { "The release file list is not ready yet." }
        val storage = info.files()
        val videoIndices = (0 until storage.numFiles()).filter { index ->
            !storage.padFileAt(index) && storage.fileSize(index) > 0L &&
                storage.fileName(index).substringAfterLast('.', "").lowercase() in VIDEO_EXTENSIONS
        }.toSet()
        require(selectedIndices.all { it in videoIndices }) { "Only video files can be selected." }
        synchronized(lock) {
            record.selectedIndices = selectedIndices
            persistIndexLocked()
        }
        selectVideoFiles(record, handle)
    }

    @Synchronized
    fun pause(id: String) {
        if (closing) return
        val record = synchronized(lock) { records[id] } ?: return
        synchronized(lock) {
            // Serialize the pause state transition with AddTorrentAlert handling.
            // Otherwise a just-added torrent can be resumed after this call pauses it.
            record.status = "paused"
            record.error = null
            record.handle?.takeIf { it.isValid }?.let {
                it.pause()
                requestResumeSave(record, it)
            }
            persistIndexLocked()
        }
    }

    @Synchronized
    fun pauseWithError(id: String, message: String) {
        if (closing) return
        val record = synchronized(lock) { records[id] } ?: return
        synchronized(lock) {
            record.status = "paused"
            record.error = message
            record.handle?.let { handle ->
                runCatching {
                    if (handle.isValid) {
                        handle.pause()
                        requestResumeSave(record, handle)
                    }
                }.onFailure { Log.w("VividTorrent", "Could not pause transfer " + record.id + " after background-start failure", it) }
            }
            persistIndexLocked()
        }
    }

    fun resumeDiscovered(id: String) = resume(id, "vivid-local-discovery", Long.MAX_VALUE)

    @Synchronized
    fun resume(id: String, authorizationGrant: String, authorizationExpiresAtEpochMs: Long) {
        check(!closing) { "The download engine is shutting down. Try again in a moment." }
        require((authorizationGrant == "vivid-local-discovery") || (authorizationGrant.isNotBlank() && authorizationExpiresAtEpochMs > System.currentTimeMillis())) {
            "A current server-verified offline permission is required to resume this download."
        }
        val record = synchronized(lock) {
            records[id]?.takeIf { it.status !in setOf("completed", "cancelled") }
        } ?: return
        record.directory.mkdirs()
        val handle = record.handle?.takeIf { it.isValid }
        val shouldSubmit = synchronized(lock) {
            // Update state before resuming/adding. AddTorrentAlert is asynchronous
            // and must never be overwritten by a late "queued" state from this caller.
            record.status = "queued"
            record.error = null
            val submit = handle == null && !record.addPending
            if (submit) record.addPending = true
            persistIndexLocked()
            submit
        }
        try {
            start()
            if (handle != null) {
                handle.resume()
            } else if (shouldSubmit) {
                // Re-add the original magnet after process death. libtorrent
                // reacquires its metadata and rechecks existing pieces in this same
                // private directory. This avoids persisting a second, potentially
                // incomplete .torrent representation alongside the magnet identity.
                File(record.directory, "metadata.torrent.enc").delete()
                session.download(addFallbackTrackers(record.magnetUri), record.directory, torrent_flags_t())
            }
        } catch (error: Throwable) {
            synchronized(lock) {
                record.addPending = false
                record.status = "failed"
                record.error = error.message ?: "The saved download could not be resumed."
                persistIndexLocked()
            }
            throw error
        }
    }

    @Synchronized
    fun cancel(id: String, deleteFiles: Boolean = true) {
        if (closing) return
        val record = synchronized(lock) { records[id] } ?: return
        synchronized(lock) {
            // Mark cancelled before removing the handle so a late AddTorrentAlert
            // cannot resume a transfer after the user has cancelled it.
            record.status = "cancelled"
            record.error = null
            record.handle?.takeIf { it.isValid }?.let { session.remove(it) }
            persistIndexLocked()
        }
        if (deleteFiles) record.directory.deleteRecursively()
    }

    @Synchronized
    fun delete(id: String) {
        if (closing) return
        val record = synchronized(lock) {
            val current = records[id] ?: return
            current.status = "cancelled"
            current.handle?.takeIf { it.isValid }?.let { session.remove(it) }
            records.remove(id)
            persistIndexLocked()
            current
        }
        record.directory.deleteRecursively()
    }

    fun hasActiveTransfers(): Boolean = synchronized(lock) {
        records.values.any { it.status in setOf("queued", "preparing", "verifying", "downloading") }
    }

    @Synchronized
    fun pauseAll() {
        if (closing) return
        val ids = synchronized(lock) {
            records.values
                .filter { it.status in setOf("queued", "preparing", "verifying", "downloading") }
                .map { it.id }
        }
        ids.forEach(::pause)
    }

    /**
     * Called only when Android interrupts a user-initiated transfer job for a
     * system reason. Preserve the queue as resumable rather than converting it
     * into a user-paused state; the rescheduled job can then reattach the handle.
     */
    @Synchronized
    fun pauseAllForSystemStop() {
        if (closing) return
        synchronized(lock) {
            records.values
                .filter { it.status in setOf("queued", "preparing", "verifying", "downloading") }
                .forEach { record ->
                    record.handle?.takeIf { it.isValid }?.let {
                        it.pause()
                        requestResumeSave(record, it)
                    }
                    record.status = "queued"
                    record.error = null
                }
            persistIndexLocked()
        }
    }

    /**
     * A process that consumed the native-start crash guard must leave interrupted
     * transfers visibly resumable. "Preparing" has only a Pause action in the UI;
     * marking these rows paused gives the user an explicit, safe retry path.
     */
    @Synchronized
    fun markInterruptedTransfersForManualRetry() {
        synchronized(lock) {
            records.values
                .filter { it.status in setOf("queued", "preparing", "verifying", "downloading") }
                .forEach { record ->
                    record.handle?.let { handle ->
                        runCatching {
                            if (handle.isValid) {
                                handle.pause()
                                requestResumeSave(record, handle)
                            }
                        }.onFailure {
                            Log.w("VividTorrent", "Could not pause interrupted transfer " + record.id, it)
                        }
                    }
                    record.status = "paused"
                    record.error = "The previous transfer start was interrupted. Tap Resume to retry safely."
                }
            persistIndexLocked()
        }
    }

    /**
     * Keep tracker and metadata failures visible instead of leaving a transfer
     * labelled "preparing" forever. A tracker failure alone is not terminal:
     * DHT/PEX and the remaining trackers may still find peers.
     */
    private fun onDiagnosticAlert(alert: Alert<*>) {
        val detail = runCatching { alert.message() }.getOrNull()
            ?.takeIf { it.isNotBlank() }
            ?: "libtorrent reported ${alert.type()}."
        when (alert.type()) {
            AlertType.LISTEN_FAILED, AlertType.DHT_ERROR, AlertType.SESSION_ERROR ->
                Log.w("VividTorrent", "Session network diagnostic ${alert.type()}: $detail")
            AlertType.LISTEN_SUCCEEDED ->
                Log.i("VividTorrent", "Libtorrent listening endpoint ready: $detail")
            else -> Unit
        }
        val torrentAlert = alert as? TorrentAlert<*> ?: return
        val handle = runCatching { torrentAlert.handle() }.getOrNull() ?: return
        val record = findRecord(handle) ?: return
        when (alert.type()) {
            AlertType.TRACKER_ERROR -> {
                synchronized(lock) {
                    if (record.status !in setOf("completed", "paused", "cancelled", "failed")) {
                        record.error = "A tracker could not be reached: $detail"
                        persistIndexLocked()
                    }
                }
                Log.w("VividTorrent", "Tracker warning for ${record.id}: $detail")
            }
            AlertType.METADATA_FAILED, AlertType.HASH_FAILED -> {
                // libtorrent can retry bad metadata or pieces after an integrity
                // mismatch. These alerts are diagnostic, not terminal by themselves.
                Log.w("VividTorrent", "Retryable integrity alert for ${record.id}: $detail")
            }
            AlertType.FILE_ERROR, AlertType.TORRENT_ERROR -> {
                synchronized(lock) {
                    if (record.status !in setOf("completed", "paused", "cancelled")) {
                        record.status = "failed"
                        record.error = if (alert.type() == AlertType.FILE_ERROR) {
                            "Vivid could not read or write the download files. Check available storage and try again. $detail"
                        } else {
                            "The torrent source reported a terminal error. $detail"
                        }
                        persistIndexLocked()
                    }
                }
                Log.e("VividTorrent", "Torrent transfer failed for ${record.id}: $detail")
            }
            else -> Log.d("VividTorrent", "Torrent state alert for ${record.id}: $detail")
        }
    }

    private fun onTorrentAdded(alert: AddTorrentAlert) {
        val handle = alert.handle()
        Log.i("VividTorrent", "Received add-torrent alert: error=${alert.error().isError()}")
        val record = findRecord(handle)
        if (record == null) {
            // A queued add may complete after its row was deleted. Never leave an
            // untracked torrent running in Vivid's private transfer directory.
            val savePath = runCatching { File(handle.savePath()).canonicalFile }.getOrNull()
            if (savePath?.parentFile == root.canonicalFile) session.remove(handle)
            return
        }
        val shouldResume = synchronized(lock) {
            record.addPending = false
            record.handle = handle
            if (alert.error().isError()) {
                record.status = "failed"
                record.error = alert.error().getMessage()
                persistIndexLocked()
                false
            } else {
                val resume = record.status !in setOf("paused", "cancelled")
                when (record.status) {
                    "cancelled" -> session.remove(handle)
                    "paused" -> handle.pause()
                    else -> record.status = "preparing"
                }
                record.error = null
                persistIndexLocked()
                resume
            }
        }
        if (alert.error().isError() || !shouldResume) return
        val metadataReady = runCatching { handle.torrentFile()?.isValid == true }.getOrDefault(false)
        if (metadataReady) {
            // Set file priorities before resuming a torrent whose metadata arrived
            // with the add alert. This prevents unwanted extras from starting first.
            selectVideoFiles(record, handle)
            val selectedForTransfer = synchronized(lock) {
                records[record.id] === record && record.status == "downloading" && record.handle === handle
            }
            if (selectedForTransfer) handle.resume()
        } else {
            // A magnet without metadata must be resumed so DHT/trackers can discover it.
            handle.resume()
        }
    }

    private fun onMetadataReceived(handle: TorrentHandle) {
        val record = findRecord(handle) ?: return
        Log.i("VividTorrent", "Metadata received for transfer ${record.id}")
        selectVideoFiles(record, handle)
    }

    private fun selectVideoFiles(record: TransferRecord, handle: TorrentHandle) {
        val mayContinue = synchronized(lock) {
            records[record.id] === record && record.status !in setOf("paused", "cancelled")
        }
        if (!mayContinue) {
            handle.pause()
            return
        }
        val info = runCatching { handle.torrentFile() }.getOrNull() ?: return
        if (!info.isValid) return
        val storage: FileStorage = info.files()
        val videoIndices = (0 until storage.numFiles()).filter { index ->
            !storage.padFileAt(index) && storage.fileSize(index) > 0L && storage.fileName(index).substringAfterLast('.', "").lowercase() in VIDEO_EXTENSIONS
        }
        val contentParts = record.contentId.split(":")
        val season = contentParts.firstOrNull { it.startsWith("s") }?.drop(1)?.toIntOrNull()
        val episode = contentParts.firstOrNull { it.startsWith("e") }?.drop(1)?.toIntOrNull()
        val requested = record.selectedIndices
        val selected = requested ?: run {
            if (season != null && episode != null) {
                val episodePattern = Regex(
                    """(?i)(?:s0?${season}e0?${episode}|${season}x0?${episode}|episode[ ._-]*0?${episode}\b)"""
                )
                val animeEpisodePattern = Regex(
                    """(?i)(?:^|[/ ._-])0?${episode}(?:[ ._-]|\(|$)"""
                )
                val seasonLabelPattern = Regex(
                    """(?i)(?:s0?${season}\b|season[ ._-]*0?${season}\b|${season}(?:st|nd|rd|th)[ ._-]*season)"""
                )
                val matchingEpisodeFiles = videoIndices.filter { index ->
                    val filePath = storage.fileName(index).replace('\\', '/')
                    episodePattern.containsMatchIn(filePath) ||
                        (animeEpisodePattern.containsMatchIn(filePath) &&
                            (season == 1 || seasonLabelPattern.containsMatchIn(filePath)))
                }
                (matchingEpisodeFiles.takeIf { it.isNotEmpty() } ?: videoIndices.takeIf { it.size == 1 }).orEmpty().toSet()
            } else if (season != null) {
                val seasonPattern = Regex(
                    """(?i)(?:s0?${season}e\d{1,2}|${season}x\d{1,2}|season[ ._-]*0?${season}\b|${season}(?:st|nd|rd|th)[ ._-]*season)"""
                )
                val matchingSeasonFiles = videoIndices.filter { index ->
                    seasonPattern.containsMatchIn(storage.fileName(index).replace('\\', '/'))
                }
                (matchingSeasonFiles.takeIf { it.isNotEmpty() } ?: videoIndices).toSet()
            } else {
                videoIndices.toSet()
            }
        }
        if (selected.isEmpty() || selected.any { it !in videoIndices }) {
            synchronized(lock) {
                record.status = "failed"
                record.error = if (episode != null && videoIndices.isNotEmpty()) {
                    "Vivid could not identify the requested episode file. Select the correct video in Downloads or search another release."
                } else {
                    "This release does not contain a supported video file."
                }
                persistIndexLocked()
            }
            handle.pause()
            return
        }
        val selectedBytes = selected.sumOf { storage.fileSize(it) }
        // On resume, already-downloaded pieces are already consuming app-private
        // storage. Compare only the remaining bytes with current free space; comparing
        // the full torrent size here incorrectly rejects partially completed downloads.
        val fileProgress = runCatching { handle.fileProgress() }
            .getOrElse { LongArray(storage.numFiles()) }
        val remainingBytes = selected.sumOf { index ->
            (storage.fileSize(index) - fileProgress.getOrElse(index) { 0L }).coerceAtLeast(0L)
        }
        val storageReserveBytes = 128L * 1024L * 1024L
        if (remainingBytes > (root.usableSpace - storageReserveBytes).coerceAtLeast(0L)) {
            synchronized(lock) {
                record.status = "failed"
                record.error = "There is not enough free space on this device for this download."
                persistIndexLocked()
            }
            handle.pause()
            return
        }
        val priorities = Array(storage.numFiles()) { index ->
            if (index in selected) Priority.DEFAULT else Priority.IGNORE
        }
        handle.prioritizeFiles(priorities)
        val firstFile = selected.minOrNull()!!
        val lastFile = selected.maxOrNull()!!
        val firstPiece = storage.pieceIndexAtFile(firstFile)
        val lastPiece = storage.lastPieceIndexAtFile(lastFile)
        if (firstPiece >= 0 && lastPiece >= firstPiece) handle.setSequentialRange(firstPiece, lastPiece)
        val shouldContinue = synchronized(lock) {
            if (records[record.id] !== record || record.status in setOf("paused", "cancelled")) {
                false
            } else {
                record.selectedIndices = selected
                record.totalBytes = selectedBytes
                record.status = "downloading"
                record.error = null
                persistIndexLocked()
                true
            }
        }
        if (!shouldContinue) {
            handle.pause()
            return
        }
        requestResumeSave(record, handle)
    }

    private fun onTorrentFinished(handle: TorrentHandle) {
        val record = findRecord(handle) ?: return
        // Disable libtorrent auto-management before pausing so a completed
        // download cannot be automatically resumed as a seed.
        handle.unsetFlags(TorrentFlags.AUTO_MANAGED)
        handle.pause()
        requestResumeSave(record, handle)
        synchronized(lock) {
            record.status = "completed"
            record.downloadedBytes = record.totalBytes
            record.error = null
            persistIndexLocked()
        }
    }

    private fun onResumeDataSaved(alert: SaveResumeDataAlert) {
        val handle = alert.handle()
        val record = findRecord(handle) ?: return
        // Fast-resume data is retained as a best-effort checkpoint. The encrypted
        // original magnet remains the recovery source of truth; on process restart
        // libtorrent reacquires metadata and verifies existing files in place.
        runCatching {
            val params = alert.params()
            val resumeBytes = AddTorrentParams.writeResumeDataBuf(params)
            writeEncrypted(File(record.directory, "fast-resume.enc"), resumeBytes)
        }.onFailure { error ->
            synchronized(lock) {
                record.error = error.message?.let { "Download is continuing; restart may need to recheck saved data: $it" }
                    ?: "Download is continuing; restart may need to recheck saved data."
                persistIndexLocked()
            }
        }
    }

    private fun requestResumeSave(record: TransferRecord, handle: TorrentHandle) {
        runCatching {
            record.lastResumeRequestAt = System.currentTimeMillis()
            handle.saveResumeData(TorrentHandle.SAVE_INFO_DICT)
        }
    }

    private fun findRecord(handle: TorrentHandle): TransferRecord? {
        val savePath = runCatching { File(handle.savePath()).canonicalPath }.getOrNull() ?: return null
        return synchronized(lock) { records.values.firstOrNull { it.directory.canonicalPath == savePath } }
    }

    private fun loadIndex() {
        if (!indexFile.isFile) return
        runCatching {
            val array = JSONArray(indexFile.readText())
            for (index in 0 until array.length()) {
                runCatching {
                    val item = array.getJSONObject(index)
                    val id = item.getString("id")
                    if (!id.matches(Regex("[a-f0-9]{32}"))) return@runCatching
                    val directory = File(root, id).canonicalFile
                    if (!directory.toPath().startsWith(root.toPath())) return@runCatching
                    val selected = item.optJSONArray("selected")?.takeIf { it.length() > 0 }?.let { values ->
                        (0 until values.length()).map { values.getInt(it) }.toSet()
                    }
                    val encryptedSource = File(directory, "source.enc")
                    val decrypted = readEncrypted(encryptedSource)?.toString(Charsets.UTF_8)
                    val legacy = item.optString("magnetUri").takeIf { it.startsWith("magnet:?", true) }
                    val magnet = decrypted ?: legacy
                    if (decrypted == null && legacy != null && !encryptedSource.exists()) {
                        writeEncrypted(encryptedSource, legacy.toByteArray(Charsets.UTF_8))
                    }
                    val sourceUnavailable = magnet.isNullOrBlank()
                    records[id] = TransferRecord(
                        id = id,
                        profileId = item.getString("profileId"),
                        contentId = item.getString("contentId"),
                        releaseId = item.optString("releaseId", "default"),
                        title = item.getString("title"),
                        magnetUri = magnet.orEmpty(),
                        directory = directory,
                        status = if (sourceUnavailable) "failed" else item.optString("status", "queued").let {
                            if (it == "downloading" || it == "preparing" || it == "verifying") "verifying" else it
                        },
                        downloadedBytes = item.optLong("downloadedBytes", 0),
                        totalBytes = item.optLong("totalBytes", 0),
                        error = if (sourceUnavailable) "Saved download credentials could not be decrypted. Remove this item and request a fresh download."
                            else if (item.isNull("error")) null else item.optString("error").takeIf { it.isNotBlank() },
                        selectedIndices = selected
                    )
                }
            }
        }
    }

    private fun persistIndexLocked() {
        val array = JSONArray()
        records.values.forEach { record ->
            array.put(JSONObject().apply {
                put("id", record.id)
                put("profileId", record.profileId)
                put("contentId", record.contentId)
                put("releaseId", record.releaseId)
                put("title", record.title)
                put("status", record.status)
                put("downloadedBytes", record.downloadedBytes)
                put("totalBytes", record.totalBytes)
                put("error", record.error ?: JSONObject.NULL)
                put("selected", record.selectedIndices?.let { selected ->
                    JSONArray().apply { selected.sorted().forEach { put(it) } }
                } ?: JSONObject.NULL)
            })
        }
        writeAtomically(indexFile, array.toString().toByteArray())
    }

    private fun encryptionKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("vivid_torrent_secret_key", null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder("vivid_torrent_secret_key", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true).build())
        return generator.generateKey()
    }

    private fun writeEncrypted(target: File, plain: ByteArray) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, encryptionKey()) }
        writeAtomically(target, cipher.iv + cipher.doFinal(plain))
    }

    private fun readEncrypted(file: File): ByteArray? = runCatching {
        val bytes = file.readBytes()
        require(bytes.size > 12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, encryptionKey(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        }
        cipher.doFinal(bytes.copyOfRange(12, bytes.size))
    }.getOrNull()

    private fun decryptToTemporary(record: TransferRecord, encryptedName: String, temporaryName: String): File? {
        val encrypted = File(record.directory, encryptedName)
        if (!encrypted.isFile) return null
        val plain = readEncrypted(encrypted) ?: return null
        val temporary = File(record.directory, temporaryName)
        FileOutputStream(temporary).use { output -> output.write(plain); output.fd.sync() }
        plain.fill(0)
        return temporary
    }

    private fun writeAtomically(target: File, bytes: ByteArray) {
        val temporary = File(target.parentFile, target.name + ".tmp")
        FileOutputStream(temporary).use { output ->
            output.write(bytes)
            output.fd.sync()
        }
        if (target.exists() && !target.delete()) throw IllegalStateException("Could not replace saved download state.")
        if (!temporary.renameTo(target)) throw IllegalStateException("Could not commit saved download state.")
    }

    private fun safeDisplayPath(path: String): String =
        path.replace('\\', '/').split('/').filter { it.isNotBlank() && it != "." && it != ".." }.joinToString("/").take(220)

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

    override fun close() {
        synchronized(this) {
            if (!started || closing) return
        }
        // Let alert callbacks acquire the engine monitor while resume data is saved.
        pauseAll()
        try { Thread.sleep(1200) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
        synchronized(this) {
            if (!started || closing) return
            // Block new engine operations and make any already-queued alert callback
            // return immediately before SessionManager.stop() joins its alert thread.
            closing = true
            session.removeListener(lifecycleListener)
            started = false
        }
        try {
            // Never hold the engine monitor while stop() joins the libtorrent alert
            // thread; an alert callback may already be waiting to enter that monitor.
            session.stop()
        } finally {
            synchronized(this) { closing = false }
        }
    }

    companion object {
        private const val RESUME_SAVE_INTERVAL_MS = 30_000L
        internal val NATIVE_FALLBACK_TRACKERS = listOf(
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://explodie.org:6969/announce",
    "http://tracker2.dler.org:80/announce",
    "http://tracker.renfei.net:8080/announce"
)

/** Mirrors the Windows engine's fallback announce set without replacing magnet-provided trackers. */
internal fun addFallbackTrackers(magnetUri: String): String {
    require(magnetUri.startsWith("magnet:?", ignoreCase = true)) { "A valid magnet link is required." }
    val additions = NATIVE_FALLBACK_TRACKERS.filter { tracker ->
        val encoded = URLEncoder.encode(tracker, Charsets.UTF_8.name()).replace("+", "%20")
        !magnetUri.contains("tr=$encoded", ignoreCase = true) &&
            !magnetUri.contains("tr=$tracker", ignoreCase = true)
    }
    if (additions.isEmpty()) return magnetUri
    val separator = if (magnetUri.endsWith("?") || magnetUri.endsWith("&")) "" else "&"
    return magnetUri + separator + additions.joinToString("&") { tracker ->
        "tr=" + URLEncoder.encode(tracker, Charsets.UTF_8.name()).replace("+", "%20")
    }
}

private val VIDEO_EXTENSIONS = setOf("mp4", "mkv", "webm", "mov", "m4v", "avi", "ts", "m2ts", "mpg", "mpeg")
    }
}
