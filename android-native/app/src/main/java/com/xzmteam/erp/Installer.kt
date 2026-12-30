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
    /** Why the last download did not end in a file, in plain words for the person (owner, 29 Dec: "নামানো যায়নি" said nothing). */
    @Volatile var why: String? = null

    /**
     * The update, downloaded with the site's own cookie (as the app's other calls, so the hosting's "One moment" check lets it through,
     * and passed once if it still answers with its page), resumed where a slow line broke off, tried up to four times, checked by its sha256.
     */
    suspend fun download(c: Context, u: Update, progress: (Int) -> Unit): File? = withContext(Dispatchers.IO) {
        why = null
        val dir = File(c.cacheDir, "update").apply { mkdirs(); listFiles()?.filter { !it.name.endsWith("-${u.build}.part") }?.forEach { it.delete() } }
        val part = File(dir, "XZM-TEAM-${u.build}.part")
        if (u.sha256.isEmpty()) part.delete()   // nothing to check it by: half of an older file is never gone on with
        val client = Api.http.newBuilder().readTimeout(90, TimeUnit.SECONDS).build()
        var passed = false
        repeat(4) { attempt ->
            try {
                val from = part.length()
                val req = Request.Builder().url(u.url).header("User-Agent", Api.agent).apply { if (from > 0) header("Range", "bytes=$from-") }.build()
                client.newCall(req).execute().use { r ->
                    val type = r.header("Content-Type").orEmpty()
                    if (type.contains("html")) {
                        // The hosting's check page in place of the file: pass it once in the hidden page, then try again.
                        if (!passed && Api.passCheck != null) { passed = true; withContext(Dispatchers.Main) { Api.passCheck?.invoke() }; part.delete(); return@repeat }
                        why = "হোস্টিং-এর নিরাপত্তা পাতা ফাইলটা আটকে দিয়েছে। নিচে \"ব্রাউজারে নামান\" চাপুন।"; part.delete(); return@withContext null
                    }
                    if (r.code == 416) { /* already whole */ } else if (!r.isSuccessful) { why = "সাইট ফাইল দেয়নি (কোড ${r.code})। একটু পরে আবার চাপুন।"; return@repeat }
                    else {
                        val resumed = r.code == 206
                        if (!resumed) part.delete()
                        val body = r.body ?: return@repeat
                        val total = (if (resumed) from else 0L) + body.contentLength()
                        var done = if (resumed) from else 0L
                        body.byteStream().use { input ->
                            java.io.FileOutputStream(part, resumed).use { o ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    o.write(buf, 0, n)
                                    done += n
                                    if (total > 0) progress((done * 100 / total).toInt())
                                }
                            }
                        }
                    }
                }
                val md = MessageDigest.getInstance("SHA-256")
                part.inputStream().use { input -> val buf = ByteArray(64 * 1024); while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) } }
                val hex = md.digest().joinToString("") { "%02x".format(it) }
                if (u.sha256.isNotEmpty() && !hex.equals(u.sha256, true)) { why = "ফাইলটা পুরো আসেনি বা বদলে গেছে। আবার চাপুন।"; part.delete(); return@repeat }
                val apk = File(dir, "XZM-TEAM-${u.build}.apk"); part.renameTo(apk)
                return@withContext apk
            } catch (e: java.io.IOException) {
                // A slow or broken line: what came is kept, the next try goes on from there.
                why = "নেট খুব ধীর বা বারবার কেটে যাচ্ছে (${part.length() / 1024} KB এসেছে)। ভালো নেটে আবার চাপুন, যেখানে থেমেছিল সেখান থেকে নামবে।"
                kotlinx.coroutines.delay(2000L * (attempt + 1))
            }
        }
        null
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
