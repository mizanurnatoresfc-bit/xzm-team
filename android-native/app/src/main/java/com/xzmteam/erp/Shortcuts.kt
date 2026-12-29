package com.xzmteam.erp

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONObject

/** What the person may do, as the site's API says it. */
fun perms(user: JSONObject?): Set<String> =
    user?.optJSONArray("permissions")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()

/** Long press on the app's icon: the person's own main pages, by what they may open. */
object Shortcuts {
    fun update(c: Context, user: JSONObject?) {
        runCatching {
            if (user == null) return ShortcutManagerCompat.removeAllDynamicShortcuts(c)
            val perms = perms(user)
            val list = buildList {
                if ("day_sheet.manage" in perms) add(Triple("day", "দিনের হিসাব", "/day-sheet" to R.drawable.o_report))
                if (user.optString("role") == "rider") add(Triple("route", "আমার রুট", "/my-route" to R.drawable.o_mapboard))
                add(Triple("here", "লোকেশন হাজিরা", "/here" to R.drawable.o_gate))
                if ("employees.view" in perms) add(Triple("people", "কর্মী", "/workforce" to R.drawable.o_team))
            }.take(ShortcutManagerCompat.getMaxShortcutCountPerActivity(c).coerceAtMost(4))
            ShortcutManagerCompat.setDynamicShortcuts(c, list.mapIndexed { i, (id, label, page) ->
                ShortcutInfoCompat.Builder(c, id).setShortLabel(label).setRank(i)
                    .setIcon(IconCompat.createWithResource(c, page.second))
                    .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE + page.first)).setClass(c, MainActivity::class.java))
                    .build()
            })
        }
    }
}
