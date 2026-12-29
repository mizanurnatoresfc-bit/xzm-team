package com.xzmteam.erp

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import org.robolectric.Robolectric
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Pictures of the app's own home for a rider, a driver and a helper, with the buttons the site gives each
 * (the site's own example words). Drawn on the build machine; the workflow keeps them for the owner. Not a test of behaviour.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w400dp-h1100dp-xxhdpi")
class ScreenPictures {
    private fun b(key: String, label: String, sub: String, main: Boolean = false) =
        JSONObject().put("key", key).put("label", label).put("sub", sub).put("main", main).put("path", "/x")

    private fun user(role: String, label: String, vararg home: JSONObject, perms: List<String> = listOf("expenses.submit", "candidates.create")) = JSONObject()
        .put("name", "নমুনা").put("role", role).put("role_label", label)
        .put("hub", JSONObject().put("id", 1).put("name", "নাটোর সদর হাব")).put("zone", JSONObject().put("id", 1).put("name", "নাটোর"))
        .put("permissions", JSONArray(perms)).put("home", JSONArray(home.toList()))

    private val common = arrayOf(
        b("expense", "খরচ জমা দিন", "১টি খরচ যাচাইয়ের অপেক্ষায়"),
        b("fuel", "তেল / চার্জের স্লিপ", "গাড়ির তেল বা অটোর চার্জ, স্লিপের ছবিসহ"),
        b("bills", "আমার নামে বিল", "কত টাকা উঠেছে, ভুল হলে জানান"),
        b("attendance_month", "আমার হাজিরা", "এ মাসে কোন দিন কী, ব্যাখ্যা"),
        b("recruit", "চাকরির বিজ্ঞপ্তি", "কোন হাবে কোন কাজে লোক লাগবে"),
        b("my_people", "আমার আনা লোক", "২ জন হাতে আছেন"),
    )

    private fun draw(name: String, u: JSONObject) { draw("$name-light", u, false); draw("$name-dark", u, true) }

    private fun draw(name: String, u: JSONObject, dark: Boolean, wait: Int = 20) {
        // Drawn into a plain activity and copied off the screen by hand: the home's running clock never lets the test rule go idle.
        val made = Robolectric.buildActivity(ComponentActivity::class.java).setup()
        val activity = made.get()
        activity.setContent {
            SiteTheme(dark = dark) { androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides false) {
                Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
                    Column(Modifier.weight(1f)) { HomeScreen(u, null, {}, {}, {}, {}, day = if ("day_sheet.manage" in perms(u)) (if (u.optString("role") == "manager") day() else ownerDay()) else null) }
                    BottomBar(Screen.Home, u) {}
                }
            } }
        }
        repeat(wait) { ShadowLooper.idleMainLooper(100, TimeUnit.MILLISECONDS) }
        val root = activity.window.decorView
        val pic = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(pic))
        val out = File(System.getProperty("pictures.dir") ?: "build/pictures").apply { mkdirs() }
        File(out, "$name.png").outputStream().use { pic.compress(Bitmap.CompressFormat.PNG, 100, it) }
        pic.recycle()
        made.pause().stop().destroy()
    }

    @Test fun rider() = draw("1-rider", user("rider", "রাইডার", b("route", "আমার রুট", "কোন এলাকা আগে, রাস্তা ও পার্সেল"), *common))

    @Test fun driver() = draw("2-driver", user("driver", "ড্রাইভার",
        b("auto", "আমার অটো · Sfc-Nat-01", "নষ্ট হলে জানান, বিল দিন, ব্যাটারি চান", true),
        b("trips", "আজকের ট্রিপ", "নাটোর থেকে নলডাঙ্গা · ২০০ পার্সেল", true),
        b("vehicle_parts", "গাড়ির পার্টস চাই", "পার্টসের আবেদন ও অবস্থা"),
        b("khata", "হাবের খাতা", "আজকের পার্সেল সংখ্যা জমা"), *common))

    @Test fun helper() = draw("3-helper", user("helper", "হেল্পার",
        b("trips", "আজকের ট্রিপ", "নাটোর থেকে নলডাঙ্গা · ২০০ পার্সেল", true),
        b("vehicle_parts", "গাড়ির পার্টস চাই", "পার্টসের আবেদন ও অবস্থা"),
        b("khata", "হাবের খাতা", "আজকের পার্সেল সংখ্যা জমা"), *common))

    @Test fun staff() = draw("9-staff", user("staff", "স্টাফ", *common))

    @Test fun dataEntry() = draw("9-data-entry", user("data_entry", "ডাটা এন্ট্রি",
        b("khata", "হাবের খাতা", "আজকের হিসাব জমা"), *common))

    /** The owner's home a moment apart, to show the van and the bike driving down the road. */
    @Test fun ownerMoving() = listOf(.15f, .38f, .62f, .85f).forEachIndexed { i, at -> stillAt = at; draw("5-owner-move-${i + 1}", user("super_admin", "সুপার অ্যাডমিন",
        perms = listOf("day_sheet.manage", "employees.view", "exits.approve", "demands.manage", "expenses.submit")).put("hub", JSONObject.NULL).put("zone", JSONObject.NULL), false, 6); stillAt = null }

    /** The attendance screen: the clock card and the round button. */
    private fun hereDay(closed: Boolean, off: Boolean, marks: Boolean, word: Boolean = marks) = JSONObject().put("closes", "11:00").put("closed", closed).put("off", off)
        .put("said", if (word) "SFC অনলাইনে হাজিরা দিয়েছি" else JSONObject.NULL).put("verdict", JSONObject.NULL).put("sheet", "/app/khata-attendance")
        .put("marks", JSONArray(if (marks) listOf(JSONObject().put("at", "৯:১২").put("says", "হাবে").put("good", true)) else emptyList()))
        .put("choices", JSONArray(listOf("yes" to "SFC অনলাইনে হাজিরা দিয়েছি", "absent" to "আসিনি, ছুটি নিইনি", "leave" to "ছুটিতে আছি").map { (c, t) -> JSONObject().put("choice", c).put("text", t) }))
        .put("reasons", JSONObject().put("text", "এসেছি, অনলাইন হাজিরা দিতে পারি নাই").put("list", JSONArray(listOf(JSONObject().put("choice", "no:login").put("text", "লগইন অ্যাপ্রুভাল নাই")))))
        .put("month", JSONObject().put("present", 21).put("late", 2).put("missing", 1).put("leave", 1).put("absent", 0))

    @Test fun hereStates() = listOf("open" to hereDay(false, false, false), "placed" to hereDay(false, false, true, false), "confirm" to hereDay(false, false, true, false), "given" to hereDay(false, false, true), "closed" to hereDay(true, false, false), "off" to hereDay(false, true, false)).forEach { (n, d) ->
        hereSample = d
        herePending = if (n == "confirm") "yes" to "SFC অনলাইনে হাজিরা দিয়েছি" else null
        val made = Robolectric.buildActivity(MainActivity::class.java)
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        activity.setContent { SiteTheme(dark = false) { androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides false) {
            Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) { Column(Modifier.weight(1f)) { HereScreen(made.get(), "t", false, {}, {}, {}) } }
        } } }
        repeat(6) { ShadowLooper.idleMainLooper(100, TimeUnit.MILLISECONDS) }
        val root = activity.window.decorView
        val pic = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(pic))
        val out = File(System.getProperty("pictures.dir") ?: "build/pictures").apply { mkdirs() }
        File(out, "11-here-$n.png").outputStream().use { pic.compress(Bitmap.CompressFormat.PNG, 100, it) }
        hereSample = null; herePending = null
    }

    @Test fun here() = listOf(false, true).forEach { dark ->
        val made = Robolectric.buildActivity(MainActivity::class.java)
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        activity.setContent { SiteTheme(dark = dark) { androidx.compose.runtime.CompositionLocalProvider(LocalMotion provides false) {
            Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) { Column(Modifier.weight(1f)) { HereScreen(made.get(), "t", false, {}, {}, {}) } }
        } } }
        repeat(6) { ShadowLooper.idleMainLooper(100, TimeUnit.MILLISECONDS) }
        val root = activity.window.decorView
        val pic = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(pic))
        val out = File(System.getProperty("pictures.dir") ?: "build/pictures").apply { mkdirs() }
        File(out, "10-here-${if (dark) "dark" else "light"}.png").outputStream().use { pic.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun zonal() = draw("9-zonal", user("zonal_manager", "জোনাল ম্যানেজার",
        perms = listOf("day_sheet.manage", "employees.view", "exits.approve", "demands.manage", "requisitions.manage")).put("hub", JSONObject.NULL))

    @Test fun manager() = draw("4-hub-manager", user("manager", "হাব ম্যানেজার",
        perms = listOf("day_sheet.manage", "employees.view", "exits.request", "demands.request", "expenses.submit", "requisitions.create", "vehicles.manage")))

    /** A hub manager with only "হাব একাউন্ট" on (owner, 29 Dec): every permission of the role, but the site says only these pages open. */
    @Test fun managerAccountOnly() = draw("4-hub-manager-account-only", user("manager", "হাব ম্যানেজার",
        perms = listOf("day_sheet.manage", "employees.view", "exits.request", "demands.request", "expenses.submit", "requisitions.create", "vehicles.manage"))
        .put("pages", JSONArray(listOf("dashboard", "day-sheet.index", "day-sheet.approvals", "day-sheet.files", "day-sheet.bank", "expenses.index", "profile", "routes.mine"))))

    /** Panels emptied at the Dec 30 release (owner: "সবার প্যানেল এখন কিছু দেখতে পাবে না"): only the home, as the site tells the app. */
    @Test fun managerEmpty() = draw("4-hub-manager-empty", user("manager", "হাব ম্যানেজার", perms = listOf("dashboard.view")).put("pages", JSONArray()))
    @Test fun riderEmpty() = draw("1-rider-empty", user("rider", "রাইডার", perms = listOf("dashboard.view")).put("pages", JSONArray()))

    @Test fun owner() = draw("5-owner", user("super_admin", "সুপার অ্যাডমিন",
        perms = listOf("day_sheet.manage", "employees.view", "exits.approve", "demands.manage", "expenses.submit")).put("hub", JSONObject.NULL).put("zone", JSONObject.NULL))

    private fun stop(key: String, name: String, says: String, line: String, done: Boolean = false, wait: String = "") =
        JSONObject().put("key", key).put("name", name).put("says", says).put("line", line).put("done", done).put("wait", wait).put("web", "/x")

    /** A hub's day half way: reports and cash written, the costs waiting for a yes, the bank next. */
    private fun day() = JSONObject()
        .put("hub", JSONObject().put("id", 1).put("name", "নাটোর সদর হাব")).put("day", "2026-12-29").put("first_day", "2026-12-01")
        .put("hubs", JSONArray()).put("days", JSONArray()).put("next", "bank").put("sent_at", JSONObject.NULL)
        .put("sums", JSONObject().put("income", 152400).put("merchant", 3500).put("expense", 1920).put("bank", 146980).put("deposit", 0).put("due", 146980))
        .put("missing", JSONArray(listOf("ব্যাংকে জমা আর স্লিপ", "টপ শিট জমা")))
        .put("stops", JSONArray(listOf(
            stop("reports", "রিপোর্টের টাকা", "৳১,৫২,৪০০", "৩টা রিপোর্ট", done = true),
            stop("cash", "Cash Payment", "২টা, ৳৩,৫০০", "লেখা হয়েছে", done = true),
            stop("costs", "খরচ", "৳১,৮৬০", "১টা মানার অপেক্ষায়", wait = "ম্যানেজারের হ্যাঁ বাকি"),
            stop("staff", "স্টাফের বিল", "৳৬০", "১ জনের বিল", done = true),
            stop("bank", "ব্যাংক", "৳১,৪৬,৯৮০ যাবে", "এখনো যাওয়া হয়নি"),
            stop("hub", "আমার হাবের খরচ", "এই মাসে বাকি নেই", "সব জমা", done = true),
            stop("sheet", "টপ শিট ও গ্রুপ", "সব শেষে জমা দিন", "বাকি"),
            stop("panel", "Steadfast", "খরচ ২টা তোলা বাকি", "০/২"),
        )))
        .put("can", JSONObject().put("write", true)).put("lines", JSONArray())

    private fun ownerDay() = day().put("hubs", JSONArray(listOf(1, 2, 3, 4, 5, 6).map { JSONObject().put("id", it) })).put("all", JSONArray(listOf(
        JSONObject().put("id", 2).put("name", "সিংড়া হাব").put("sent", false).put("due", 84300).put("days", 2),
        JSONObject().put("id", 3).put("name", "বড়াইগ্রাম হাব").put("sent", false).put("due", 0).put("days", 0),
        JSONObject().put("id", 1).put("name", "নাটোর সদর হাব").put("sent", false).put("due", 0).put("days", 0),
        JSONObject().put("id", 4).put("name", "গুরুদাসপুর হাব").put("sent", true).put("due", 0).put("days", 0),
        JSONObject().put("id", 5).put("name", "লালপুর হাব").put("sent", true).put("due", 0).put("days", 0),
        JSONObject().put("id", 6).put("name", "বাগাতিপাড়া হাব").put("sent", true).put("due", 0).put("days", 0),
    )))

    private fun board(name: String, sheetOpen: Boolean, data: () -> JSONObject = ::day) {
        for (dark in listOf(false, true)) {
            val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
            activity.setContent {
                SiteTheme(dark = dark) {
                    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
                    Box(Modifier.weight(1f)) {
                        DayBoard(data(), false, null, null, null, {}, {}, {}, {}, {}, {}, {})
                        FromBelow(open = sheetOpen, title = "রিপোর্টের টাকা", onClose = {}) {
                            Lines("রিপোর্টের টাকা", "প্রতি লাইনে রিপোর্ট ID আর টাকা, যেমন: 776611  52,000",
                                listOf(JSONObject().put("id", 1).put("kind", "report").put("ref", "776611").put("amount", 52000)), true, false, {}, {})
                        }
                    }
                    BottomBar(Screen.Day, JSONObject().put("role", "manager").put("permissions", JSONArray(listOf("day_sheet.manage")))) {}
                    }
                }
            }
            repeat(20) { ShadowLooper.idleMainLooper(100, TimeUnit.MILLISECONDS) }
            val root = activity.window.decorView
            val pic = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
            root.draw(Canvas(pic))
            val out = File(System.getProperty("pictures.dir") ?: "build/pictures").apply { mkdirs() }
            File(out, "$name-${if (dark) "dark" else "light"}.png").outputStream().use { pic.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test fun accounts() = board("6-accounts", false)

    @Test fun accountsWork() = board("7-accounts-work", true)

    @Test fun accountsOwner() = board("8-accounts-owner", false, ::ownerDay)

    /** The app's one bottom bar for each role, as it stands under a site page too: drawn alone, to put under the site's pictures. */
    @Test fun bars() {
        val roles = mapOf("admin" to listOf("day_sheet.manage"), "zonal" to listOf("day_sheet.manage"), "manager" to listOf("day_sheet.manage"),
            "staff" to listOf<String>(), "rider" to listOf<String>(), "driver" to listOf<String>(), "helper" to listOf<String>(), "data" to listOf<String>())
        for ((name, perms) in roles) for (dark in listOf(false, true)) for ((at, lit) in listOf("home" to Screen.Home, "day" to Screen.Day, "site" to Screen.Site(ALL, Screen.Home))) {
            if (at == "day" && "day_sheet.manage" !in perms) continue
            val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
            val u = JSONObject().put("role", if (name == "rider") "rider" else name).put("permissions", JSONArray(perms))
            activity.setContent { SiteTheme(dark = dark) { Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
                Box(Modifier.weight(1f)) {}
                BottomBar(lit, u) {}
            } } }
            repeat(10) { ShadowLooper.idleMainLooper(100, TimeUnit.MILLISECONDS) }
            val root = activity.window.decorView
            val pic = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
            root.draw(Canvas(pic))
            val out = File(System.getProperty("pictures.dir") ?: "build/pictures").apply { mkdirs() }
            File(out, "bar-$name-$at-${if (dark) "dark" else "light"}.png").outputStream().use { pic.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }
}
