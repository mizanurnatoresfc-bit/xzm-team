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
    private val agent = "XZMTeamApp/${BuildConfig.VERSION_NAME} (Android ${Build.VERSION.RELEASE})"

    // Slow mobile data: wait long enough for a 2G page, but never hang for ever.
    private val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .cookieJar(WebViewCookies)
        .build()
    private val noRedirect = http.newBuilder().followRedirects(false).followSslRedirects(false).build()

    private suspend fun call(method: String, path: String, body: JSONObject? = null, token: String? = null): JSONObject =
        withContext(Dispatchers.IO) {
            val req = Request.Builder().url("$site/api/v1$path")
                .header("Accept", "application/json")
                .header("User-Agent", agent)
                .apply { if (token != null) header("Authorization", "Bearer $token") }
                .method(method, body?.toString()?.toRequestBody(json) ?: if (method == "GET") null else "{}".toRequestBody(json))
                .build()
            try {
                http.newCall(req).execute().use { res ->
                    val text = res.body?.string().orEmpty()
                    answer(res.code, res.isSuccessful, text)
                }
            } catch (e: IOException) {
                throw ApiError("ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না। নেট চালু করে আবার চেষ্টা করুন।")
            }
        }

    private fun answer(code: Int, ok: Boolean, text: String): JSONObject {
        val obj = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
        if (!ok) {
            val errors = obj.optJSONObject("errors")
            val field = errors?.keys()?.asSequence()?.firstOrNull()
            val first = field?.let { errors.optJSONArray(it)?.optString(0) }
            val msg = first ?: obj.optString("message").ifBlank { message(code) }.let { if (code in 500..599) message(code) else it }
            throw ApiError(msg, code, obj.optString("code").ifBlank { null }, field)
        }
        return obj
    }

    /** A form to one of the day's own pages, with a photo if there is one; the page's own words come back. */
    suspend fun send(method: String, path: String, token: String, fields: Map<String, String>, photo: java.io.File? = null, photoField: String = "slip"): JSONObject =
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
                http.newCall(req).execute().use { res -> answer(res.code, res.isSuccessful, res.body?.string().orEmpty()) }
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
            val page = http.newCall(Request.Builder().url("$site/login").header("User-Agent", agent).build()).execute()
                .use { it.body?.string().orEmpty() }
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
    suspend fun update(): Update? = withContext(Dispatchers.IO) {
        runCatching {
            val apk = http.newCall(Request.Builder().url("$site/download/apk.json").header("User-Agent", agent).build()).execute()
                .use { JSONObject(it.body!!.string()) }
            val health = runCatching { call("GET", "/health") }.getOrNull()
            Update(
                build = apk.optInt("build"),
                version = apk.optString("version"),
                url = site + apk.optString("url", "/download/XZM-TEAM.apk"),
                minimum = health?.optString("min_android_version")?.toIntOrNull() ?: 0,
            )
        }.getOrNull()
    }
}

data class Update(val build: Int, val version: String, val url: String, val minimum: Int) {
    val newer get() = build > BuildConfig.VERSION_CODE
    val required get() = minimum > BuildConfig.VERSION_CODE
}
