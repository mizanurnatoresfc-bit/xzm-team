package com.xzmteam.erp

import android.content.Context
import org.json.JSONObject

/** The last answers seen on this phone, for slow or no network (read only; nothing is written from them). Cleared at sign-out. */
object Offline {
    private fun prefs(c: Context) = c.getSharedPreferences("offline", Context.MODE_PRIVATE)

    fun keep(c: Context, key: String, value: JSONObject) {
        prefs(c).edit().putString(key, value.toString()).putLong("$key@", System.currentTimeMillis()).apply()
    }

    /** The kept answer and when it was kept; nothing older than 3 days. */
    fun get(c: Context, key: String): Pair<JSONObject, Long>? {
        val at = prefs(c).getLong("$key@", 0)
        if (System.currentTimeMillis() - at > 3 * 86_400_000L) return null
        return prefs(c).getString(key, null)?.let { runCatching { JSONObject(it) to at }.getOrNull() }
    }

    fun forget(c: Context) = prefs(c).edit().clear().apply()
}
