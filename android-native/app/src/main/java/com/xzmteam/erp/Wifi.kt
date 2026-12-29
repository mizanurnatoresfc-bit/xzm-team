package com.xzmteam.erp

import android.content.Context
import android.net.wifi.WifiManager
import org.json.JSONObject

/** The router the phone is on, for attendance by the hub's Wi-Fi ("লোকেশন হাজিরা"). Android tells it only with the Location permission and Location on. */
object Wifi {
    fun now(c: Context): JSONObject {
        val out = JSONObject()
        if (!Track.allowed(c)) return out
        val wm = c.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return out
        @Suppress("DEPRECATION") val i = runCatching { wm.connectionInfo }.getOrNull() ?: return out
        val bssid = real(i.bssid) ?: return out
        return out.put("bssid", bssid).put("ssid", i.ssid?.trim('"')?.takeIf { it.isNotBlank() && it != "<unknown ssid>" } ?: "")
    }

    /** Null for the address Android gives when it may not tell the real one. */
    fun real(b: String?): String? = b?.lowercase()?.takeIf { Regex("([0-9a-f]{2}:){5}[0-9a-f]{2}").matches(it) && it != "02:00:00:00:00:00" && it != "00:00:00:00:00:00" }
}
