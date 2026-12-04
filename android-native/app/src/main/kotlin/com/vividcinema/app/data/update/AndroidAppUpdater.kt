package com.vividcinema.app.data.update

import android.app.Activity
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Environment
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import com.vividcinema.app.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

data class AndroidUpdateInfo(
    val versionCode: Int,
    val versionName: String,
    val apkUrl: String,
    val sha256: String
)

/**
 * Optional, signed-release APK updater for direct distribution.
 *
 * A missing manifest simply means no update is currently published. Android always
 * retains final control of installation; this class never performs a silent install.
 */
class AndroidAppUpdater(private val activity: Activity) {
    companion object {
        private const val MANIFEST_URL =
            "https://github.com/sensorylog/vivid-cinema/releases/latest/download/android-update.json"
        private const val EXPECTED_APK_PREFIX =
            "https://github.com/sensorylog/vivid-cinema/releases/download/"
        private val http = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .callTimeout(12, TimeUnit.SECONDS)
            .build()
    }

    private val downloadManager =
        activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private var activeDownloadId: Long? = null
    private var receiver: BroadcastReceiver? = null

    fun checkForUpdate(onAvailable: (AndroidUpdateInfo) -> Unit) {
        val request = Request.Builder()
            .url(MANIFEST_URL)
            .header("Accept", "application/json")
            .header("User-Agent", "Vivid-Cinema-Android")
            .get()
            .build()

        http.newCall(request).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: java.io.IOException) = Unit

            override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                val info = response.use {
                    if (!it.isSuccessful) return@use null
                    val json = it.body?.string()?.let { body -> runCatching { JSONObject(body) }.getOrNull() }
                        ?: return@use null
                    val versionCode = json.optInt("versionCode", 0)
                    val versionName = json.optString("versionName").take(32)
                    val apkUrl = json.optString("apkUrl")
                    val sha256 = json.optString("sha256").lowercase()
                    val uri = runCatching { Uri.parse(apkUrl) }.getOrNull()
                    if (versionCode <= BuildConfig.VERSION_CODE ||
                        versionName.isBlank() ||
                        uri?.scheme != "https" ||
                        uri.host != "github.com" ||
                        !apkUrl.startsWith(EXPECTED_APK_PREFIX) ||
                        !sha256.matches(Regex("^[a-f0-9]{64}$"))
                    ) null else AndroidUpdateInfo(versionCode, versionName, apkUrl, sha256)
                }
                if (info != null) activity.runOnUiThread {
                    if (!activity.isFinishing && !activity.isDestroyed) onAvailable(info)
                }
            }
        })
    }

    fun downloadAndInstall(info: AndroidUpdateInfo) {
        if (activeDownloadId != null) {
            Toast.makeText(activity, "An update is already downloading.", Toast.LENGTH_SHORT).show()
            return
        }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")
            )
            activity.startActivity(settingsIntent)
            Toast.makeText(
                activity,
                "Allow Vivid Cinema to install updates, then tap Update again.",
                Toast.LENGTH_LONG
            ).show()
            return
        }

        val request = DownloadManager.Request(Uri.parse(info.apkUrl))
            .setTitle("Vivid Cinema update")
            .setDescription("Downloading version ${info.versionName}")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(false)
            .setDestinationInExternalFilesDir(
                activity,
                Environment.DIRECTORY_DOWNLOADS,
                "vivid-cinema-update-${info.versionCode}.apk"
            )

        val id = runCatching { downloadManager.enqueue(request) }.getOrElse {
            Toast.makeText(activity, "The update could not be downloaded.", Toast.LENGTH_LONG).show()
            return
        }
        activeDownloadId = id

        val completionReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L) != id) return
                unregisterReceiver()
                val query = DownloadManager.Query().setFilterById(id)
                val cursor = downloadManager.query(query)
                val status = cursor.use {
                    if (!it.moveToFirst()) DownloadManager.STATUS_FAILED
                    else it.getInt(it.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                }
                val apkUri = downloadManager.getUriForDownloadedFile(id)
                if (status != DownloadManager.STATUS_SUCCESSFUL || apkUri == null) {
                    activeDownloadId = null
                    Toast.makeText(activity, "The update download failed. Please try again.", Toast.LENGTH_LONG).show()
                    return
                }

                val actualHash = runCatching {
                    val input = activity.contentResolver.openInputStream(apkUri) ?: error("APK unavailable")
                    input.use { stream ->
                        val digest = MessageDigest.getInstance("SHA-256")
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            val count = stream.read(buffer)
                            if (count < 0) break
                            digest.update(buffer, 0, count)
                        }
                        digest.digest().joinToString("") { byte -> "%02x".format(byte) }
                    }
                }.getOrNull()
                if (actualHash == null || !MessageDigest.isEqual(
                        actualHash.toByteArray(Charsets.US_ASCII),
                        info.sha256.toByteArray(Charsets.US_ASCII)
                    )
                ) {
                    downloadManager.remove(id)
                    activeDownloadId = null
                    Toast.makeText(activity, "The update could not be verified and was discarded.", Toast.LENGTH_LONG).show()
                    return
                }

                activeDownloadId = null
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                runCatching { activity.startActivity(installIntent) }.onFailure {
                    Toast.makeText(activity, "Android could not open the installer.", Toast.LENGTH_LONG).show()
                }
            }
        }
        receiver = completionReceiver
        ContextCompat.registerReceiver(
            activity,
            completionReceiver,
            IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        Toast.makeText(activity, "Vivid Cinema update downloading.", Toast.LENGTH_SHORT).show()
    }

    fun dispose() {
        unregisterReceiver()
    }

    private fun unregisterReceiver() {
        receiver?.let { registered ->
            runCatching { activity.unregisterReceiver(registered) }
        }
        receiver = null
    }
}
