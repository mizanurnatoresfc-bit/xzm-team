package com.xzmteam.erp

import java.net.URI

/** Which addresses are the site's own: only those open inside the app and may use what the app gives a page. No Android in here, so it is tested by itself. */
object Links {
    private fun parse(url: String?) = runCatching { URI(url!!.substringBefore('#').substringBefore('?')) }.getOrNull()

    fun ownHost(h: String?): Boolean = h == "xzmteam.com" || h?.endsWith(".xzmteam.com") == true

    /** https on the site's own hosts; [demo]: the demo site of a test build ("" in every other). */
    fun isSite(url: String?, demo: String = BuildConfig.DEMO_SITE): Boolean {
        val u = parse(url) ?: return false
        if (u.userInfo != null) return false
        if (demo.isNotEmpty()) return "${u.scheme}://${u.authority}" == demo
        return u.scheme == "https" && ownHost(u.host) && u.port == -1
    }

    /** The last page comes back when the app is opened again, but none of these. */
    fun worthKeeping(path: String) = listOf("/login", "/logout", "/password", "/get-app", "/download").none { path.startsWith(it) }

    enum class Back { LEAVE, HISTORY, UP, HOME }

    /**
     * The phone's back from a page of the site. One that a notification or a link opened has nothing behind it: then the page above it
     * ([up], the arrow in its own top bar), else the home, and only from there out of the app.
     */
    fun back(path: String?, canGoBack: Boolean, up: String?): Back = when {
        isTop(path) -> Back.LEAVE
        canGoBack -> Back.HISTORY
        isSite(up) && !samePlace(up, path) -> Back.UP
        else -> Back.HOME
    }

    private fun samePlace(url: String?, path: String?) = (parse(url)?.path ?: "").trimEnd('/') == (path ?: "").trimEnd('/')

    /** Where the phone's back button leaves the app: nothing of the site stands above these. */
    fun isTop(path: String?) = (path ?: "/").trimEnd('/') in setOf("", "/dashboard", "/login")
}
