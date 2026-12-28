package com.xzmteam.erp

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** A new version from inside the app: downloaded here, checked, and handed to Android's installer (one tap on Install). */
object Installer {
    private val http = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()

    /** Downloads the APK, reporting 0..100; null when it fails or its fingerprint is not the one the site gave. */
    suspend fun download(c: Context, u: Update, progress: (Int) -> Unit): File? = withContext(Dispatchers.IO) {
        runCatching {
            val dir = File(c.cacheDir, "update").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val out = File(dir, "XZM-TEAM-${u.build}.apk")
            val md = MessageDigest.getInstance("SHA-256")
            http.newCall(Request.Builder().url(u.url).header("User-Agent", Api.agent).build()).execute().use { r ->
                if (!r.isSuccessful) return@use null
                val body = r.body ?: return@use null
                val total = body.contentLength()
                var done = 0L
                body.byteStream().use { input ->
                    out.outputStream().use { o ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            o.write(buf, 0, n)
                            md.update(buf, 0, n)
                            done += n
                            if (total > 0) progress((done * 100 / total).toInt())
                        }
                    }
                }
                val hex = md.digest().joinToString("") { "%02x".format(it) }
                if (u.sha256.isNotEmpty() && !hex.equals(u.sha256, true)) { out.delete(); null } else out
            }
        }.getOrNull()
    }

    /** Android asks once whether this app may install updates. */
    fun mayInstall(c: Context) = Build.VERSION.SDK_INT < 26 || c.packageManager.canRequestPackageInstalls()

    fun askPermission(c: Context) {
        c.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${c.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    fun install(c: Context, apk: File) {
        val uri = FileProvider.getUriForFile(c, "${c.packageName}.files", apk)
        c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
