package com.xzmteam.erp

import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

/** "দিনের হিসাব" as this phone saw it last, to read without a net: three days at most, gone at the sign-out. The page gives it (public/js/form-keep.js). */
object LastDay {
    private const val DAYS = 3 * 86_400_000L
    private fun prefs(c: Context) = c.getSharedPreferences("day", Context.MODE_PRIVATE)

    fun keep(c: Context, json: String) = if (json.isBlank() || json.length > 300_000) forget(c) else prefs(c).edit().putString("json", json).apply()
    fun forget(c: Context) = prefs(c).edit().clear().apply()

    /** Only to the one who is signed in on this phone. */
    fun of(c: Context, user: String?): JSONObject? = prefs(c).getString("json", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
        ?.takeIf { user != null && it.optString("who") == user && System.currentTimeMillis() - it.optLong("at") in 0..DAYS }

    fun show(c: Context, d: JSONObject) {
        val px = { n: Int -> (n * c.resources.displayMetrics.density).toInt() }
        val night = Appearance.night(c)
        val ink = if (night) 0xFFE3E8F4.toInt() else 0xFF0B1A30.toInt()
        val list = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL; setPadding(px(20), px(8), px(20), px(16)) }
        fun line(text: String, size: Float, bold: Boolean, top: Int) = TextView(c).apply {
            this.text = text; textSize = size; setTextColor(ink); setPadding(0, px(top), 0, px(4)); if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        }
        val at = android.text.format.DateFormat.format("dd/MM/yyyy, h:mm a", d.optLong("at"))
        list.addView(line("পুরোনো কপি, শেষ দেখা $at। এর পরে কিছু বদলে থাকতে পারে। এখানে শুধু দেখা যায়।", 15f, false, 0))
        val parts = d.optJSONArray("parts")
        for (i in 0 until (parts?.length() ?: 0)) {
            val rows = parts!!.optJSONArray(i)?.optJSONArray(1) ?: continue
            if (rows.length() == 0) continue
            list.addView(line(parts.getJSONArray(i).optString(0), 17f, true, 14).also { androidx.core.view.ViewCompat.setAccessibilityHeading(it, true) })
            for (k in 0 until rows.length()) {
                val r = rows.optJSONArray(k) ?: continue
                list.addView(LinearLayout(c).apply {   // read out as one: what it is and how much
                    contentDescription = r.optString(0) + ", " + r.optString(1); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES; isFocusable = true
                    addView(line(r.optString(0), 16f, false, 6).apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
                    addView(line(r.optString(1), 16f, true, 6).apply { gravity = Gravity.END; importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
                }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            }
        }
        android.app.AlertDialog.Builder(c).setTitle("দিনের হিসাব · " + d.optString("hub") + " · " + d.optString("day"))
            .setView(ScrollView(c).apply { addView(list) }).setPositiveButton("বন্ধ করুন", null).show()
    }
}
