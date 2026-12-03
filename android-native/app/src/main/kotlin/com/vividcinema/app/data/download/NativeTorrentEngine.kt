package com.vividcinema.app.data.download

import android.content.Context
import org.libtorrent4j.AlertListener
import org.libtorrent4j.LibTorrent
import org.libtorrent4j.SessionManager
import org.libtorrent4j.alerts.AddTorrentAlert
import org.libtorrent4j.alerts.Alert
import org.libtorrent4j.alerts.AlertType
import org.libtorrent4j.alerts.TorrentFinishedAlert
import org.libtorrent4j.swig.torrent_flags_t
import java.io.File

/**
 * Native transfer runtime. Engine-specific concepts remain internal to this adapter;
 * app-facing screens use ordinary download labels and progress.
 *
 * Provider authorization is mandatory. This class does not discover titles,
 * query public indexes, or scrape third-party player pages.
 */
class NativeTorrentEngine(context: Context) : AutoCloseable {
    data class AuthorizedTransferSource(
        val contentId: String,
        val displayTitle: String,
        val magnetUri: String,
        val explicitlyAuthorizedForOffline: Boolean
    )

    private val root = File(context.applicationContext.filesDir, "native-transfers").apply { mkdirs() }
    private val session = SessionManager()
    @Volatile private var started = false

    private val lifecycleListener = object : AlertListener {
        override fun types(): IntArray = intArrayOf(
            AlertType.ADD_TORRENT.swig(),
            AlertType.TORRENT_FINISHED.swig()
        )

        override fun alert(alert: Alert<*>) {
            when (alert) {
                is AddTorrentAlert -> alert.handle().resume()
                // Offline downloads stop once complete. Vivid does not silently
                // keep completed files uploading in the background.
                is TorrentFinishedAlert -> alert.handle().pause()
            }
        }
    }

    fun engineVersion(): String = LibTorrent.libtorrent4jVersion()

    @Synchronized
    fun start() {
        if (started) return
        session.addListener(lifecycleListener)
        session.start()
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
        if (!started) return
        started = false
        session.removeListener(lifecycleListener)
        Thread({ runCatching { session.stop() } }, "vivid-native-transfer-stop").apply {
            isDaemon = true
            start()
        }
    }
}
