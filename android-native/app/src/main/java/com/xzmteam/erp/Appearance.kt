package com.xzmteam.erp

import android.content.Context
import android.content.res.Configuration

/**
 * Light or dark, as on the site: light unless the person picks dark or "ফোনের মতো" (the site's key xzm.appearance.v2, same three words).
 * Only the site has the switch; the app keeps the pick for what it draws itself, and for the page before its own storage is read.
 */
object Appearance {
    @Volatile var now = "light"
        private set

    fun load(c: Context) { now = clean(prefs(c).getString("mode", null)) }

    fun pick(v: String, c: Context) {
        now = clean(v)
        prefs(c).edit().putString("mode", now).apply()
    }

    fun night(c: Context) = now == "dark" ||
        (now == "system" && c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)

    private fun clean(v: String?) = if (v == "dark" || v == "system") v else "light"
    private fun prefs(c: Context) = c.getSharedPreferences("look", Context.MODE_PRIVATE)
}
