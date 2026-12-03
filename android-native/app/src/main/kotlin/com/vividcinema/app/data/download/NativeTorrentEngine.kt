package com.vividcinema.app.data.download

import android.content.Context
import org.libtorrent4j.LibTorrent
import org.libtorrent4j.SessionManager
import org.libtorrent4j.swig.torrent_flags_t
import java.io.File
import java.util.concurrent.Executors

/**
 * Native transfer runtime. The UI only receives ordinary download states;
 * engine-specific concepts remain internal to this adapter.
 *
 * A provider must explicitly authorize offline use before a source can enter
 * this engine. The engine never discovers titles or scrapes public indexes.
 */
class NativeTorrentEngine(context: Context) : AutoCloseable {
    data class AuthorizedTransferSource(
        val contentId: String,
        val displayTitle: String,
        val magnetUri: String,
        val explicitlyAuthorizedForOffline: Boolean
    )

    private val appContext = context.applicationContext
    private val root = File(appContext.filesDir, "native-transfers").apply { mkdirs() }
    private val session = SessionManager()
    private val lifecycleExecutor = Executors.newSingleThreadExecutor()
    @Volatile private var started = false

    fun engineVersion(): String = LibTorrent.libtorrent4jVersion()

    @Synchronized
    fun start() {
        if (started) return
        session.start()
        // Vivid is an offline-download client, not a sharing client. Completed
        // transfers are not intentionally kept active for upload/seeding.
        session.maxActiveSeeds(0)
        started = true
    }

    @Synchronized
    fun enqueue(source: AuthorizedTransferSource): File {
        require(source.explicitlyAuthorizedForOffline) {
            "This title is not authorized for offline download."
        }
        require(source.contentId.isNotBlank() && source.displayTitle.isNotBlank()) {
            "Download title information is incomplete."
        }
        require(source.magnetUri.startsWith("magnet:?", ignoreCase = true)) {
            "The authorized provider returned an unsupported transfer source."
        }
        start()
        val safeId = source.contentId.replace(Regex("[^A-Za-z0-9._-]"), "_").take(100)
        require(safeId.isNotBlank()) { "Invalid download identity." }
        val destination = File(root, safeId).canonicalFile
        require(destination.toPath().startsWith(root.canonicalFile.toPath())) {
            "Invalid download destination."
        }
        destination.mkdirs()
        session.download(source.magnetUri, destination, torrent_flags_t())
        return destination
    }

    @Synchronized
    fun pauseAll() {
        if (started) session.pause()
    }

    @Synchronized
    fun resumeAll() {
        if (started) session.resume()
    }

    @Synchronized
    override fun close() {
        if (!started) {
            lifecycleExecutor.shutdown()
            return
        }
        started = false
        lifecycleExecutor.execute {
            runCatching { session.stop() }
            lifecycleExecutor.shutdown()
        }
    }
}
