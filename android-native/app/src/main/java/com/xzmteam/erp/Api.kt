package com.xzmteam.erp

import android.os.Build
import android.webkit.CookieManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** What the server said, in Bangla, for the screen. */
class ApiError(message: String, val status: Int = 0, val code: String? = null, val field: String? = null) : Exception(message)

/**
 * The site's cookies live in the WebView's own store, so a sign-in made here is the same sign-in the site's pages see.
 * The Capacitor app kept them there too, which is why people already signed in stay signed in after this update.
 */
private object WebViewCookies : CookieJar {
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val store = CookieManager.getInstance()
        cookies.forEach { store.setCookie(url.toString(), it.toString()) }
        store.flush()
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val raw = CookieManager.getInstance().getCookie(url.toString()) ?: return emptyList()
        return raw.split(";").mapNotNull { Cookie.parse(url, it.trim()) }
    }
}

object Api {
    private val site = BuildConfig.SITE
    private val json = "application/json; charset=utf-8".toMediaType()
    /** The phone's own browser name, so the hosting's check that a browser passed also lets these calls through. */
    var agent = "XZMTeamApp/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE})"

    /** Opens the site once in a hidden page, which passes the hosting's "One moment, please" check and keeps its cookie. */
    var passCheck: (suspend () -> Unit)? = null

    fun init(context: android.content.Context) {
        agent = runCatching { android.webkit.WebSettings.getDefaultUserAgent(context) }.getOrDefault(agent) + " XZMTeamApp/" + BuildConfig.VERSION_NAME
    }

    /** The hosting answered with its own page instead of the site's JSON. */
    private fun isCheck(code: Int, type: String?, text: String) = type?.contains("html") == true && (code == 200 || code == 403 || code == 409 || code == 503) && text.trimStart().startsWith("<")

    // Slow mobile data: wait long enough for a 2G page, but never hang for ever.
    internal val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .cookieJar(WebViewCookies)
        .build()
    private val noRedirect = http.newBuilder().followRedirects(false).followSslRedirects(false).build()

    private suspend fun call(method: String, path: String, body: JSONObject? = null, token: String? = null, again: Boolean = true): JSONObject =
        withContext(Dispatchers.IO) {
            val req = Request.Builder().url("$site/api/v1$path")
                .header("Accept", "application/json")
                .header("User-Agent", agent)
                .apply { if (token != null) header("Authorization", "Bearer $token") }
                .method(method, body?.toString()?.toRequestBody(json) ?: if (method == "GET") null else "{}".toRequestBody(json))
                .build()
            try {
                val (code, ok, type, text) = http.newCall(req).execute().use { res -> Quad(res.code, res.isSuccessful, res.header("Content-Type"), res.body?.string().orEmpty()) }
                if (isCheck(code, type, text)) {
                    if (!again || passCheck == null) throw ApiError("সাইটের নিরাপত্তা যাচাই চলছে। একটু পরে আবার চেষ্টা করুন।")
                    withContext(Dispatchers.Main) { passCheck?.invoke() }
                    return@withContext call(method, path, body, token, false)
                }
                answer(code, ok, text)
            } catch (e: IOException) {
                throw ApiError("ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। নেট চালু করে আবার চেষ্টা করুন।")
            }
        }

    /** Set by the app: what to do when the site says this account can no longer work. */
    @Volatile var blocked: ((String) -> Unit)? = null

    private fun answer(code: Int, ok: Boolean, text: String): JSONObject {
        val obj = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
        if (!ok) {
            val errors = obj.optJSONObject("errors")
            val field = errors?.keys()?.asSequence()?.firstOrNull()
            val first = field?.let { errors.optJSONArray(it)?.optString(0) }
            val msg = first ?: obj.optString("message").ifBlank { message(code) }.let { if (code in 500..599) message(code) else it }
            val c = obj.optString("code").ifBlank { null }
            // The account was switched off (or has no role, zone or hub) while signed in: the whole app signs out and says why.
            if (c == "account_blocked") blocked?.let { go -> android.os.Handler(android.os.Looper.getMainLooper()).post { go(msg) } }
            throw ApiError(msg, code, c, field)
        }
        return obj
    }

    /** A form to one of the day's own pages, with a photo if there is one; the page's own words come back. */
    suspend fun send(method: String, path: String, token: String, fields: Map<String, String>, photo: java.io.File? = null, photoField: String = "slip", again: Boolean = true): JSONObject =
        withContext(Dispatchers.IO) {
            val body = if (photo != null) {
                okhttp3.MultipartBody.Builder().setType(okhttp3.MultipartBody.FORM).apply {
                    fields.forEach { (k, v) -> addFormDataPart(k, v) }
                    addFormDataPart(photoField, "photo.jpg", photo.asRequestBody("image/jpeg".toMediaType()))
                }.build()
            } else {
                FormBody.Builder().apply { fields.forEach { (k, v) -> add(k, v) } }.build()
            }
            val req = Request.Builder().url("$site/api/v1$path")
                .header("Accept", "application/json").header("User-Agent", agent).header("Authorization", "Bearer $token")
                .method(method, if (method == "DELETE" && fields.isEmpty()) null else body).build()
            try {
                val (code, ok, type, text) = http.newCall(req).execute().use { res -> Quad(res.code, res.isSuccessful, res.header("Content-Type"), res.body?.string().orEmpty()) }
                if (isCheck(code, type, text)) {
                    if (!again || passCheck == null) throw ApiError("সাইটের নিরাপত্তা যাচাই চলছে। একটু পরে আবার চেষ্টা করুন।")
                    withContext(Dispatchers.Main) { passCheck?.invoke() }
                    return@withContext send(method, path, token, fields, photo, photoField, false)
                }
                answer(code, ok, text)
            } catch (e: IOException) {
                throw ApiError("ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। নেট চালু করে আবার চেষ্টা করুন।")
            }
        }

    suspend fun get(token: String, path: String) = call("GET", path, token = token)

    suspend fun post(token: String, path: String, body: JSONObject = JSONObject()) = call("POST", path, body, token)

    suspend fun day(token: String, hub: Int?, day: String?): JSONObject =
        call("GET", "/day" + listOfNotNull(hub?.let { "hub=$it" }, day?.let { "day=$it" }).joinToString("&").let { if (it.isEmpty()) "" else "?$it" }, token = token)
            .getJSONObject("data")

    private fun message(status: Int) = when (status) {
        401 -> "লগইনের মেয়াদ শেষ। আবার লগইন করুন।"
        403 -> "এই কাজের অনুমতি নেই।"
        429 -> "অনেকবার চেষ্টা হয়েছে। এক মিনিট পরে আবার চেষ্টা করুন।"
        in 500..599 -> "সার্ভারে সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।"
        else -> "কিছু একটা ঠিক হয়নি ($status)।"
    }

    suspend fun login(login: String, password: String): JSONObject = call("POST", "/auth/login", JSONObject()
        .put("login", login).put("password", password).put("device_name", "${Build.MANUFACTURER} ${Build.MODEL}".take(100)))

    suspend fun me(token: String) = call("GET", "/auth/me", token = token)

    suspend fun changePassword(token: String, current: String, new: String) = call("POST", "/auth/password", JSONObject()
        .put("current_password", current).put("password", new).put("password_confirmation", new), token)

    suspend fun logout(token: String) = runCatching { call("POST", "/auth/logout", token = token) }

    /**
     * Signs the site's pages in too, with the same login and password, so nobody signs in twice.
     * False when the site did not take it; the pages then show their own login, as before.
     */
    suspend fun webLogin(login: String, password: String): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val get = { http.newCall(Request.Builder().url("$site/login").header("User-Agent", agent).build()).execute().use { it.body?.string().orEmpty() } }
            var page = get()
            if (!page.contains("_token") && passCheck != null) {   // the hosting's check stood in front of the page
                withContext(Dispatchers.Main) { passCheck?.invoke() }
                page = get()
            }
            val csrf = Regex("name=\"_token\"\\s+value=\"([^\"]+)\"").find(page)?.groupValues?.get(1)
                ?: Regex("name=\"csrf-token\"\\s+content=\"([^\"]+)\"").find(page)?.groupValues?.get(1)
                ?: return@runCatching false
            val form = FormBody.Builder().add("_token", csrf).add("login", login).add("password", password).add("remember", "1").build()
            noRedirect.newCall(Request.Builder().url("$site/login").header("User-Agent", agent).post(form).build()).execute().use { res ->
                val to = res.header("Location").orEmpty()
                res.code in 300..399 && !to.trimEnd('/').endsWith("/login")
            }
        }.getOrDefault(false)
    }

    fun clearWebSession() {
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().flush()
    }

    /** The newest APK on the site, and the oldest app the site still serves. Null when the net is down. */
    /** The newest version for this person: the staff one (get-app), and for the owner also the test one. */
    /** A look for an update that says why it found none: no net, the hosting's check page in place of the file, or already the newest. */
    suspend fun look(test: Boolean): Pair<Update?, String?> = withContext(Dispatchers.IO) {
        if (BuildConfig.TEST_APP) return@withContext null to "XZM TEST নিজে আপডেট নেয় না: নতুন XZM TEST ফাইল বসাতে হয়।"
        var why: String? = null
        val found = listOfNotNull("/download/apk.json", if (test) "/download/apk-test.json" else null).mapNotNull { path ->
            try {
                val body = http.newCall(Request.Builder().url("$site$path?t=${System.currentTimeMillis() / 60000}").header("User-Agent", agent).header("Cache-Control", "no-cache").build()).execute()
                    .use { r -> if (!r.isSuccessful) { why = "সাইট উত্তর দেয়নি (কোড ${r.code})। একটু পরে আবার চাপুন।"; null } else r.body?.string() }
                    ?: return@mapNotNull null
                if (body.trimStart().startsWith("<")) { why = "হোস্টিং-এর নিরাপত্তা পাতা ফাইলটা আটকে দিয়েছে। একটু পরে আবার চাপুন, না হলে ব্রাউজার থেকে নামান।"; return@mapNotNull null }
                val apk = JSONObject(body)
                Update(apk.optInt("build"), apk.optString("version"), site + apk.optString("url", "/download/XZM-TEAM.apk"), 0, apk.optString("sha256"), path.contains("test"))
            } catch (e: java.io.IOException) { why = "নেট নেই বা সাইটে পৌঁছানো যায়নি।"; null } catch (e: Exception) { why = "আপডেটের ফাইল পড়া যায়নি।"; null }
        }.maxByOrNull { it.build }
        found to (if (found == null) why ?: "আপডেটের খবর পাওয়া যায়নি।" else null)
    }

    suspend fun update(test: Boolean = false): Update? = withContext(Dispatchers.IO) {
        if (BuildConfig.TEST_APP) return@withContext null   // XZM TEST: the site's APKs are XZM TEAM's; it is replaced only by a new XZM TEST file
        val health = runCatching { call("GET", "/health") }.getOrNull()
        val minimum = health?.optString("min_android_version")?.toIntOrNull() ?: 0
        listOfNotNull("/download/apk.json", if (test) "/download/apk-test.json" else null).mapNotNull { path ->
            runCatching {
                val apk = http.newCall(Request.Builder().url("$site$path").header("User-Agent", agent).header("Cache-Control", "no-cache").build()).execute()
                    .use { JSONObject(it.body!!.string()) }
                Update(apk.optInt("build"), apk.optString("version"), site + apk.optString("url", "/download/XZM-TEAM.apk"), minimum, apk.optString("sha256"), path.contains("test"))
            }.getOrNull()
        }.maxByOrNull { it.build }
    }
}

private data class Quad(val code: Int, val ok: Boolean, val type: String?, val text: String)

data class Update(val build: Int, val version: String, val url: String, val minimum: Int, val sha256: String = "", val test: Boolean = false) {
    val newer get() = build > BuildConfig.VERSION_CODE
    val required get() = minimum > BuildConfig.VERSION_CODE
}
