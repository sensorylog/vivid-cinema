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
import androidx.core.content.ContextCompat
import com.vividcinema.app.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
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
        private const val RELEASES_URL =
            "https://api.github.com/repos/sensorylog/vivid-cinema/releases?per_page=100"
        private const val UPDATE_CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000L
        private const val UPDATE_PREFERENCES = "vivid_android_update_feed"
        private const val EXPECTED_APK_PREFIX =
            "/sensorylog/vivid-cinema/releases/download/"
        private val ANDROID_TAG = Regex("^android-v(\\d+)\\.(\\d+)\\.(\\d+)$", RegexOption.IGNORE_CASE)
        private val http = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .callTimeout(20, TimeUnit.SECONDS)
            .build()

        private data class ReleaseCandidate(
            val tag: String,
            val major: Int,
            val minor: Int,
            val patch: Int,
            val manifestUrl: String
        )

        /**
         * Android releases deliberately use android-v* tags so the desktop
         * latest-release pointer remains owned by Windows. Select the highest
         * Android semantic version, then validate its signed APK manifest.
         */
        private fun fetchLatestAndroidUpdate(releasesBody: String): AndroidUpdateInfo? {
            val releases = JSONArray(releasesBody)
            val candidates = mutableListOf<ReleaseCandidate>()
            for (index in 0 until releases.length()) {
                val release = releases.optJSONObject(index) ?: continue
                if (release.optBoolean("draft", false) || release.optBoolean("prerelease", false)) continue
                val tag = release.optString("tag_name")
                val match = ANDROID_TAG.matchEntire(tag) ?: continue
                val assets = release.optJSONArray("assets") ?: continue
                var manifestUrl = ""
                var hasApk = false
                for (assetIndex in 0 until assets.length()) {
                    val asset = assets.optJSONObject(assetIndex) ?: continue
                    when (asset.optString("name")) {
                        "android-update.json" -> manifestUrl = asset.optString("browser_download_url")
                        "Vivid-Cinema-Android.apk" -> hasApk = true
                    }
                }
                if (!hasApk || manifestUrl.isBlank()) continue
                val manifestUri = runCatching { Uri.parse(manifestUrl) }.getOrNull() ?: continue
                val expectedManifestPath = EXPECTED_APK_PREFIX + tag + "/android-update.json"
                if (manifestUri.scheme != "https" || manifestUri.host != "github.com" ||
                    manifestUri.path != expectedManifestPath) continue
                candidates += ReleaseCandidate(
                    tag = tag,
                    major = match.groupValues[1].toInt(),
                    minor = match.groupValues[2].toInt(),
                    patch = match.groupValues[3].toInt(),
                    manifestUrl = manifestUrl
                )
            }
            val latest = candidates.sortedWith(
                compareByDescending<ReleaseCandidate> { it.major }
                    .thenByDescending { it.minor }
                    .thenByDescending { it.patch }
            ).firstOrNull() ?: return null

            val manifestRequest = Request.Builder()
                .url(latest.manifestUrl)
                .header("Accept", "application/json")
                .header("User-Agent", "Vivid-Cinema-Android")
                .get()
                .build()
            val manifestBody = http.newCall(manifestRequest).execute().use { response ->
                if (!response.isSuccessful) return null
                response.body?.string() ?: return null
            }
            val manifest = JSONObject(manifestBody)
            val versionCode = manifest.optInt("versionCode", 0)
            val versionName = manifest.optString("versionName")
            val packageName = manifest.optString("packageName")
            val apkUrl = manifest.optString("apkUrl")
            val sha256 = manifest.optString("sha256").lowercase()
            val apkUri = runCatching { Uri.parse(apkUrl) }.getOrNull() ?: return null
            val expectedVersion = "${latest.major}.${latest.minor}.${latest.patch}"
            val expectedApkPath = EXPECTED_APK_PREFIX + latest.tag + "/Vivid-Cinema-Android.apk"
            if (versionCode <= 0 || versionName != expectedVersion ||
                packageName != BuildConfig.APPLICATION_ID ||
                apkUri.scheme != "https" || apkUri.host != "github.com" ||
                apkUri.path != expectedApkPath ||
                !sha256.matches(Regex("^[a-f0-9]{64}$"))) return null
            if (versionCode <= BuildConfig.VERSION_CODE) return null
            return AndroidUpdateInfo(versionCode, versionName, apkUrl, sha256)
        }
    }

    private val downloadManager =
        activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private var activeDownloadId: Long? = null
    private var receiver: BroadcastReceiver? = null
    private val updatePreferences = activity.getSharedPreferences(UPDATE_PREFERENCES, Context.MODE_PRIVATE)

    fun dismiss(versionCode: Int) {
        updatePreferences.edit().putInt("dismissed_version_code", versionCode).apply()
    }

    fun checkForUpdate(onAvailable: (AndroidUpdateInfo) -> Unit) {
        val now = System.currentTimeMillis()
        val lastChecked = updatePreferences.getLong("checked_at", 0L)
        if (lastChecked > 0L && now >= lastChecked && now - lastChecked < UPDATE_CHECK_COOLDOWN_MS) return
        val request = Request.Builder()
            .url(RELEASES_URL)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "Vivid-Cinema-Android")
            .get()
            .build()

        http.newCall(request).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: java.io.IOException) {
                updatePreferences.edit().putLong("checked_at", System.currentTimeMillis()).apply()
            }

            override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                updatePreferences.edit().putLong("checked_at", System.currentTimeMillis()).apply()
                val releasesBody = response.use {
                    if (!it.isSuccessful) return
                    it.body?.string() ?: return
                }
                val info = runCatching { fetchLatestAndroidUpdate(releasesBody) }.getOrNull()
                if (info != null && info.versionCode > updatePreferences.getInt("dismissed_version_code", 0)) activity.runOnUiThread {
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
