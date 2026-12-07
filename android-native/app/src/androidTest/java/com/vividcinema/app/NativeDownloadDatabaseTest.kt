package com.vividcinema.app

import android.database.sqlite.SQLiteDatabase
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.vividcinema.app.data.download.DownloadDb
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeDownloadDatabaseTest {
    @Test
    fun upgradesLegacyDirectDownloadsWithProfileOwnershipDefaults() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.deleteDatabase("vivid-downloads.db")
        context.getDatabasePath("vivid-downloads.db").parentFile?.mkdirs()
        val legacy = SQLiteDatabase.openOrCreateDatabase(context.getDatabasePath("vivid-downloads.db"), null)
        legacy.execSQL("CREATE TABLE jobs (id TEXT PRIMARY KEY, content_id TEXT NOT NULL, title TEXT NOT NULL, file_name TEXT NOT NULL, host TEXT NOT NULL, status TEXT NOT NULL, downloaded INTEGER NOT NULL, total INTEGER NOT NULL, error TEXT, local_uri TEXT, updated_at INTEGER NOT NULL)")
        legacy.execSQL("INSERT INTO jobs (id,content_id,title,file_name,host,status,downloaded,total,error,local_uri,updated_at) VALUES ('legacy-job','movie:550','Legacy movie','movie.mp4','downloads.example.org','paused',12,100,NULL,NULL,1)")
        legacy.close()

        val helper = DownloadDb(context)
        val upgraded = helper.find("legacy-job")
        assertEquals("owner", upgraded?.profileId)
        assertEquals("default", upgraded?.releaseId)
        helper.close()
        context.deleteDatabase("vivid-downloads.db")
    }
}
