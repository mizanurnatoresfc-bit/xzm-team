package com.xzmteam.erp

import android.content.Context
import org.json.JSONObject

/** The API token and the user it belongs to. Kept in the app's private storage only. */
class Session(context: Context) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)

    val token: String? get() = prefs.getString("token", null)
    val user: JSONObject? get() = prefs.getString("user", null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun save(token: String, user: JSONObject) = prefs.edit().putString("token", token).putString("user", user.toString()).apply()
    fun saveUser(user: JSONObject) = prefs.edit().putString("user", user.toString()).apply()
    fun clear() = prefs.edit().clear().apply()
}
