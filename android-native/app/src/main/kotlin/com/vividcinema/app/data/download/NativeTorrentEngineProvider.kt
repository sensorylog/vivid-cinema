package com.vividcinema.app.data.download

import android.content.Context

/**
 * One libtorrent session per app process. The foreground transfer service and
 * repository share this instance so a screen recreation cannot create a second
 * native session over the same staging folders.
 */
object NativeTorrentEngineProvider {
    @Volatile
    private var instance: NativeTorrentEngine? = null

    fun get(context: Context): NativeTorrentEngine {
        return instance ?: synchronized(this) {
            instance ?: NativeTorrentEngine(context.applicationContext).also { instance = it }
        }
    }
}
