package com.xzmteam.erp

import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.ValueCallback
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.WebChromeClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.ComponentActivity
import kotlinx.coroutines.launch
import androidx.lifecycle.lifecycleScope
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File
import kotlin.math.max

/** The site's home, the first page of the app. */
const val HOME = "/dashboard"

/** One WebView with the site in it, and around it only what is the phone's: no net, updates, and the mark while a rider's location is sent. */
class MainActivity : ComponentActivity() {
    lateinit var site: SitePage
        private set
    lateinit var session: Session
        private set

    private var filesBack: ValueCallback<Array<Uri>>? = null
    private var photo: File? = null

    /** Android asks one thing at a time: a second question while the first is on the screen is refused unseen. So the others wait their turn. */
    private val questions: Turns<Array<String>, Map<String, Boolean>> = Turns { permissions.launch(it) }

    private val chooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val back = filesBack ?: return@registerForActivityResult
        filesBack = null
        // Several pictures at once stand in clipData; some galleries put the first one in data too, and then only that one would be sent.
        val several = result.data?.clipData?.takeIf { result.resultCode == RESULT_OK && (it.itemCount > 1 || result.data?.data == null) }?.let { clip -> (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri } }
        val picked = several?.ifEmpty { null } ?: WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)?.toList()
        val shot = photo?.takeIf { result.resultCode == RESULT_OK && it.length() > 0 }
        lifecycleScope.launch {   // not on the screen's own thread: a big picture takes a second or two on a cheap phone
            val files = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                when {
                    !picked.isNullOrEmpty() -> picked.map { runCatching { Photos.light(this@MainActivity, it) }.getOrNull() ?: it }
                    shot != null -> listOf(shrink(shot))
                    else -> null
                }
            }
            back.onReceiveValue(files?.toTypedArray())
        }
    }

    private val permissions: androidx.activity.result.ActivityResultLauncher<Array<String>> = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        questions.answered(granted)
    }

    /** The first page has shown (the start screen stays until then, at most 3 seconds). */
    @Volatile var ready = false

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        val started = System.currentTimeMillis()
        splash.setKeepOnScreenCondition { !ready && System.currentTimeMillis() - started < 3000 }
        super.onCreate(savedInstanceState)
        session = Session(this)
        Appearance.load(this)
        site = SitePage(this)
        Api.init(this)
        Api.passCheck = ::passCheck
        Notices.setUp(this)
        // The person was switched off or signed out elsewhere: the site's own page says so, and its next sign-in links the app again.
        Api.blocked = { signedOut() }
        build()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = back()
        })
        site.open(intent?.let(::pageOf) ?: lastPage() ?: HOME)
        lifecycleScope.launch {
            val token = session.token
            update = Api.update(test = isOwner())
            if (token != null) refresh(token)
            showUpdate()
        }
    }

    private lateinit var line: ProgressBar
    private lateinit var offline: LinearLayout
    private lateinit var offTitle: TextView
    private lateinit var offText: TextView
    private lateinit var news: TextView
    private lateinit var mark: TextView

    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    private fun build() {
        val root = FrameLayout(this)
        // Android 15 draws the app under the phone's bars: the page stays between them, and above the keyboard.
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val b = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.displayCutout() or androidx.core.view.WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            androidx.core.view.WindowInsetsCompat.CONSUMED
        }
        root.addView(site.view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        line = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { isIndeterminate = true }
        root.addView(line, FrameLayout.LayoutParams(MATCH_PARENT, dp(3), Gravity.TOP))
        offline = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; visibility = View.GONE; setPadding(dp(24), dp(24), dp(24), dp(24)); isClickable = true
            val ink = if (Appearance.night(this@MainActivity)) 0xFFE3E8F4.toInt() else 0xFF0B1A30.toInt()
            setBackgroundColor(if (Appearance.night(this@MainActivity)) 0xFF0F1628.toInt() else 0xFFF0F4F9.toInt())
            offTitle = TextView(context).apply { textSize = 20f; setTextColor(ink); gravity = Gravity.CENTER; setTypeface(typeface, android.graphics.Typeface.BOLD) }
            offText = TextView(context).apply { textSize = 16f; gravity = Gravity.CENTER; setTextColor(ink); setPadding(0, dp(12), 0, dp(16)) }
            addView(offTitle, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(offText, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(Button(context).apply { text = "আবার চেষ্টা করুন"; textSize = 17f; minHeight = dp(52); setTextColor(android.graphics.Color.WHITE)
                background = android.graphics.drawable.GradientDrawable().apply { setColor(0xFF007A5F.toInt()); cornerRadius = dp(13).toFloat() }; setOnClickListener { again() } }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        root.addView(offline, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        news = TextView(this).apply {
            textSize = 16f; visibility = View.GONE; setTextColor(0xFF8A5600.toInt()); setPadding(dp(16), dp(14), dp(16), dp(14))
            background = android.graphics.drawable.GradientDrawable().apply { setColor(0xFFFFFAF0.toInt()); setStroke(dp(1), 0xFFEFC062.toInt()); cornerRadius = dp(13).toFloat() }
            setOnClickListener { update?.let(::getUpdate) }
        }
        // On top: the site's own menu stands at the bottom.
        root.addView(news, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.TOP).apply { setMargins(dp(12), dp(62), dp(12), 0) })
        mark = TextView(this).apply {
            text = "📍 লোকেশন চালু (কাজের জন্য)"; textSize = 12f; visibility = View.GONE; setTextColor(android.graphics.Color.WHITE); setPadding(dp(10), dp(4), dp(10), dp(4))
            background = android.graphics.drawable.GradientDrawable().apply { setColor(0xE6007A5F.toInt()); cornerRadius = dp(12).toFloat() }
        }
        root.addView(mark, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.BOTTOM or Gravity.START).apply { setMargins(dp(8), 0, 0, dp(84)) })
        setContentView(root)
        site.onState = { loading, off ->
            line.visibility = if (loading) View.VISIBLE else View.GONE
            when {
                off -> {
                    failed = true
                    offTitle.text = if (site.unsafe) "নিরাপদ সংযোগ হয়নি" else "ইন্টারনেট সংযোগ নেই"
                    offText.text = if (site.unsafe) "ফোনের তারিখ আর সময় ঠিক আছে কি না দেখুন। পাবলিক Wi-Fi-তে থাকলে মোবাইল ডেটা দিয়ে চেষ্টা করুন।" else "মোবাইল ডেটা বা Wi-Fi চালু করুন। সংযোগ ফিরলে পাতাটা নিজে খুলবে।"
                    offline.visibility = View.VISIBLE
                    watchNet()
                }
                loading -> failed = false
                !failed -> offline.visibility = View.GONE
            }
            if (!loading) ready = true
        }
    }

    /** The page now loading did not come: its "finished" that follows is not a page. */
    private var failed = false
    private var netWatch: android.net.ConnectivityManager.NetworkCallback? = null

    private fun again() {
        netWatch?.let { runCatching { getSystemService(android.net.ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } }
        netWatch = null
        site.again()
    }

    /** Back online: the page comes back by itself. */
    private fun watchNet() {
        if (netWatch != null) return
        val cm = getSystemService(android.net.ConnectivityManager::class.java) ?: return
        val since = android.os.SystemClock.elapsedRealtime()
        val cb = object : android.net.ConnectivityManager.NetworkCallback() {
            // Said at once when the phone has a net already and it is the site that did not answer: then not again and again without a pause.
            override fun onAvailable(network: android.net.Network) {
                val self = this
                val wait = if (android.os.SystemClock.elapsedRealtime() - since < 2000) 15_000L else 0L
                site.view.postDelayed({ if (netWatch === self && !isDestroyed) again() }, wait)
            }
        }
        val asked = android.net.NetworkRequest.Builder().addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
        if (runCatching { cm.registerNetworkCallback(asked, cb) }.isSuccess) netWatch = cb
    }

    override fun onDestroy() {
        Api.blocked = null
        netWatch?.let { runCatching { getSystemService(android.net.ConnectivityManager::class.java)?.unregisterNetworkCallback(it) } }
        super.onDestroy()
    }

    /** The phone's back: first what lies open on the page closes (the site's xzmBack), then the page before, and from the home out of the app. */
    fun back() {
        site.view.evaluateJavascript("window.xzmBack?xzmBack():false") { r ->
            if (r == "true") return@evaluateJavascript
            if (Links.isTop(site.view.url?.let { Uri.parse(it).path }) || !site.view.canGoBack()) moveTaskToBack(true) else site.view.goBack()
        }
    }

    private fun isOwner() = session.user?.optString("role") == "super_admin"

    /** The site's page signed somebody in and fetched the app its token (Bridge.link): from here on notifications and a rider's location work. */
    fun link(json: String) {
        val d = runCatching { org.json.JSONObject(json) }.getOrNull() ?: return
        val token = d.optString("token").ifBlank { null } ?: return
        val user = d.optJSONObject("user") ?: return
        if (session.user?.optString("id") != user.optString("id")) Notices.forget(this)   // somebody else's phone until now
        session.save(token, user)
        lifecycleScope.launch { working(token) }
    }

    /** Opened again with the token of last time: still good? */
    private suspend fun refresh(token: String) {
        val me = runCatching { Api.me(token) }.getOrElse { e -> if ((e as? ApiError)?.status == 401 && session.token == token) signedOut(); return }   // the page may have linked a new one in the meantime
        session.saveUser(me.optJSONObject("data") ?: me)
        working(token)
    }

    private suspend fun working(token: String) {
        if (isFinishing || isDestroyed) return
        Shortcuts.update(this, session.user)
        if (isRider() && !trackAsked) askTrack() else askNotifications()
        startTrack()
        runCatching { Notices.check(this, token) }
        runCatching { Instant.start(this, token) }
    }

    /** "লগআউট" on the site, or the token is no longer good: what the app kept of the person goes too. The site's own sign-out goes on by itself. */
    fun signedOut() {
        val token = session.token ?: return
        stopTrack()
        session.clear()
        Shortcuts.update(this, null)
        getSharedPreferences("last", MODE_PRIVATE).edit().clear().apply()
        Notices.forget(this)
        lifecycleScope.launch { Instant.forget(this@MainActivity, token); Api.logout(token) }
    }

    /** A rider: the app's own notice first, then Android's question. */
    private fun askTrack() {
        android.app.AlertDialog.Builder(this).setTitle("কাজের সময় আপনার লোকেশন").setCancelable(false)
            .setMessage("অ্যাপ খোলা থাকলে প্রতি ৫ মিনিটে আপনার অবস্থান শুধু মালিক (অ্যাডমিন) দেখবেন, শুধু রুটের কাজের জন্য। অ্যাপ বন্ধ বা পেছনে থাকলে পাঠানো হয় না। স্ক্রিনের নিচে চিহ্ন থাকবে।")
            .setPositiveButton("অনুমতি দিন") { _, _ -> agreeTrack(true) }.setNegativeButton("এখন না") { _, _ -> agreeTrack(false); askNotifications() }.show()
    }

    private var update: Update? = null
    private var getting = false

    private fun showUpdate() {
        val u = update ?: return
        if (u.required) {
            android.app.AlertDialog.Builder(this).setTitle("নতুন সংস্করণ লাগবে").setCancelable(false)
                .setMessage("এই অ্যাপটা পুরনো হয়ে গেছে। কাজ চালাতে নতুন সংস্করণ ${u.version} নামিয়ে ইনস্টল করুন।").setPositiveButton("নামান", null).show()
                .getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener { getUpdate(u) }   // stays until the new one is in
        }
        if (u.newer) { news.text = "নতুন সংস্করণ ${u.version}${if (u.test) " (পরীক্ষার)" else ""} এসেছে। চাপ দিয়ে বসান।"; news.visibility = View.VISIBLE }
    }

    private fun getUpdate(u: Update) {
        if (getting) return
        news.visibility = View.VISIBLE
        if (!Installer.mayInstall(this)) { news.text = "ফোনের সেটিংসে \"এই উৎস থেকে অ্যাপ বসানো\" চালু করে ফিরে এসে আবার চাপুন।"; Installer.askPermission(this); return }
        getting = true
        news.text = "নামছে…"
        lifecycleScope.launch {
            val apk = Installer.download(this@MainActivity, u) { p -> runOnUiThread { if (getting) news.text = "নামছে… $p%" } }
            getting = false
            if (apk != null) { news.visibility = View.GONE; Installer.install(this@MainActivity, apk) }
            else news.text = (Installer.why ?: "নামানো যায়নি।") + " আবার চাপুন।"
        }
    }

    /** "rgb(r, g, b)" from the page; null when it cannot be read. */
    private fun rgb(css: String): Int? = Regex("""rgba?\((\d+),\s*(\d+),\s*(\d+)""").find(css)?.destructured?.let { (r, g, b) ->
        android.graphics.Color.rgb(r.toInt(), g.toInt(), b.toInt())
    }

    fun paintBars(top: String, bottom: String) {
        val t = rgb(top) ?: return
        paintBars(t, rgb(bottom) ?: t)
    }

    /** The app's own screens: the phone's bars in the page's colours, with icons that can be read on them. */
    fun paintBars(t: Int, b: Int) {
        @Suppress("DEPRECATION") window.statusBarColor = t
        @Suppress("DEPRECATION") window.navigationBarColor = b
        androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = androidx.core.graphics.ColorUtils.calculateLuminance(t) > 0.5
            isAppearanceLightNavigationBars = androidx.core.graphics.ColorUtils.calculateLuminance(b) > 0.5
        }
    }

    /** A rider's location is being sent now: the mark on the screen shows it. */
    private var tracking = false
        set(on) { field = on; mark.visibility = if (on) View.VISIBLE else View.GONE }
    private var trackJob: kotlinx.coroutines.Job? = null

    /** The rider said yes in the app's own notice (kept), before Android's own question. */
    private val trackAgreed get() = getSharedPreferences("track", MODE_PRIVATE).getBoolean("yes", false)

    private fun agreeTrack(yes: Boolean) {
        getSharedPreferences("track", MODE_PRIVATE).edit().putBoolean("yes", yes).putBoolean("asked", true).apply()
        if (yes) {
            questions.ask(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) { startTrack(); askNotifications() }
        }
    }

    private val trackAsked get() = getSharedPreferences("track", MODE_PRIVATE).getBoolean("asked", false)

    private fun isRider() = session.token != null && session.user?.optString("role") == "rider"

    /** Only while the app is on the screen: once now, then every 5 minutes. */
    fun startTrack() {
        if (!isRider() || !trackAgreed || !Track.allowed(this) || trackJob?.isActive == true) { tracking = trackJob?.isActive == true; return }
        trackJob = lifecycleScope.launch {
            tracking = true
            while (true) {
                val token = session.token ?: break
                Track.now(this@MainActivity)?.let { l -> runCatching { Track.send(token, l) } }
                kotlinx.coroutines.delay(Track.EVERY_MS)
            }
            tracking = false
        }
    }

    fun stopTrack() {
        trackJob?.cancel()
        trackJob = null
        tracking = false
    }

    override fun onResume() {
        super.onResume()
        startTrack()
    }

    override fun onStop() {
        super.onStop()
        stopTrack()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        pageOf(intent)?.let(site::open)
    }

    /** The page a notification, an icon shortcut or a xzmteam.com link (from WhatsApp, SMS, mail) asks for. */
    private fun pageOf(intent: Intent): String? {
        intent.getStringExtra("open")?.let { return it }
        val u = intent.data ?: return null
        if (intent.action != Intent.ACTION_VIEW || u.scheme != "https" || !Links.ownHost(u.host)) return null
        return (u.encodedPath ?: "/").ifEmpty { "/" } + (u.encodedQuery?.let { "?$it" } ?: "")
    }

    /** Opening the app again soon after: the page the person was on (within 12 hours, signed in). */
    private fun lastPage(): String? {
        if (session.token == null) return null
        val p = getSharedPreferences("last", MODE_PRIVATE)
        if (System.currentTimeMillis() - p.getLong("at", 0) > 12 * 3600_000L) return null
        return p.getString("page", null)?.takeIf { it != HOME }
    }

    fun printPage(view: android.webkit.WebView, title: String) {
        val pm = getSystemService(android.print.PrintManager::class.java) ?: return
        runCatching { pm.print(title.take(60), view.createPrintDocumentAdapter(title.take(60)), android.print.PrintAttributes.Builder().build()) }
    }

    fun copyText(text: String) {
        val cm = getSystemService(android.content.ClipboardManager::class.java) ?: return
        cm.setPrimaryClip(android.content.ClipData.newPlainText("XZM TEAM", text))
        if (android.os.Build.VERSION.SDK_INT < 33) android.widget.Toast.makeText(this, "কপি হয়েছে", android.widget.Toast.LENGTH_SHORT).show()
    }

    /** The site's get-app page, opened inside the app: looks for a newer one here. */
    fun onGetApp() {
        lifecycleScope.launch {
            update = Api.update(test = isOwner()) ?: update
            if (update?.newer == true) showUpdate()
            else android.widget.Toast.makeText(this@MainActivity, "আপনি নতুন অ্যাপেই আছেন (${BuildConfig.VERSION_NAME})।", android.widget.Toast.LENGTH_LONG).show()
        }
    }

    /** An APK link on the site (get-app): the same in-app download and install as the update bar. */
    fun installFrom(url: String) {
        if (!Installer.mayInstall(this)) { Installer.askPermission(this); return }
        android.widget.Toast.makeText(this, "নতুন সংস্করণ নামছে…", android.widget.Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val apk = Installer.download(this@MainActivity, Update(0, "", url, 0)) {}
            if (apk == null) android.widget.Toast.makeText(this@MainActivity, "নামানো যায়নি। নেট দেখে আবার চেষ্টা করুন।", android.widget.Toast.LENGTH_LONG).show()
            else Installer.install(this@MainActivity, apk)
        }
    }

    fun keepPage(url: String) {
        val u = Uri.parse(url)
        val path = u.encodedPath ?: return
        if (!Links.worthKeeping(path)) return
        getSharedPreferences("last", MODE_PRIVATE).edit().putString("page", path + (u.encodedQuery?.let { "?$it" } ?: "")).putLong("at", System.currentTimeMillis()).apply()
    }

    /** Android 13 and later ask once whether the app may show notifications. */
    fun askNotifications() {
        if (android.os.Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) {
            questions.ask(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) { }
        }
    }

    /** The site's "গ্রুপে পাঠান": its pictures and text to the phone's share sheet (WhatsApp and the rest). */
    fun shareFiles(json: String) {
        runCatching {
            val d = org.json.JSONObject(json)
            val dir = File(cacheDir, "share").apply { deleteRecursively(); mkdirs() }
            val files = d.optJSONArray("files")
            val uris = ArrayList<Uri>()
            for (i in 0 until (files?.length() ?: 0)) {
                val f = files!!.getJSONObject(i)
                val name = f.optString("name").replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "picture-$i.png" }
                val out = File(dir, "${i}-$name")
                out.writeBytes(android.util.Base64.decode(f.optString("data"), android.util.Base64.DEFAULT))
                uris += FileProvider.getUriForFile(this, "$packageName.files", out)
            }
            val text = listOf(d.optString("text"), d.optString("url")).filter { it.isNotBlank() }.joinToString("\n")
            val send = if (uris.size > 1) Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            else Intent(Intent.ACTION_SEND).apply { uris.firstOrNull()?.let { putExtra(Intent.EXTRA_STREAM, it) } }
            // A paper (PDF, Excel) under its own type, so the right apps are offered.
            val types = (0 until (files?.length() ?: 0)).map { files!!.getJSONObject(it).optString("type") }.distinct()
            send.type = if (uris.isEmpty()) "text/plain" else types.singleOrNull()?.takeIf { "/" in it } ?: if (types.all { it.startsWith("image/") }) "image/*" else "*/*"
            if (text.isNotBlank()) send.putExtra(Intent.EXTRA_TEXT, text)
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            startActivity(Intent.createChooser(send, "পাঠান"))
        }.onFailure { android.widget.Toast.makeText(this, "পাঠানো গেল না।", android.widget.Toast.LENGTH_SHORT).show() }
    }

    /** A file the page made itself (a picture, a paper): into Downloads. */
    fun saveFile(name: String, mime: String, b64: String) {
        runCatching {
            val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
            val clean = name.replace(Regex("[\\/:*?\"<>|]"), "_").ifBlank { "file" }
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                val values = android.content.ContentValues().apply {
                    put(android.provider.MediaStore.Downloads.DISPLAY_NAME, clean)
                    put(android.provider.MediaStore.Downloads.MIME_TYPE, mime)
                }
                val uri = contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
                contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
            } else {
                File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), clean).writeBytes(bytes)
            }
            android.widget.Toast.makeText(this, "সেভ হয়েছে: $clean (Download)", android.widget.Toast.LENGTH_LONG).show()
        }.onFailure { android.widget.Toast.makeText(this, "সেভ করা গেল না।", android.widget.Toast.LENGTH_SHORT).show() }
    }

    override fun onPause() {
        super.onPause()
        android.webkit.CookieManager.getInstance().flush()
    }

    /** A hidden page of the site, loaded until it has passed the hosting's check (15 seconds at most). */
    private suspend fun passCheck() {
        val page = android.webkit.WebView(this)
        page.settings.javaScriptEnabled = true
        page.settings.domStorageEnabled = true
        page.settings.userAgentString = page.settings.userAgentString + " XZMTeamApp/" + BuildConfig.VERSION_NAME
        kotlinx.coroutines.withTimeoutOrNull(15_000) {
            kotlinx.coroutines.suspendCancellableCoroutine<Unit> { done ->
                page.webViewClient = object : android.webkit.WebViewClient() {
                    override fun onPageFinished(view: android.webkit.WebView, url: String?) {
                        // The check's own page is titled "One moment, please..."; the site's has its own title.
                        if (view.title?.contains("moment", true) != true && done.isActive) done.resumeWith(Result.success(Unit))
                    }
                }
                page.loadUrl(BuildConfig.SITE + "/login")
            }
        }
        android.webkit.CookieManager.getInstance().flush()
        page.destroy()
    }

    private fun has(permission: String) = ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private var askedExact = false

    fun askLocation(done: (Boolean) -> Unit) {
        val wanted = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        // "Approximate" only (Android 12 and later): 2 km wide and without the Wi-Fi's name, so attendance at the hub can not be told. Asked once more for the exact one.
        if (has(Manifest.permission.ACCESS_FINE_LOCATION) || (askedExact && wanted.any(::has))) return done(true)
        if (wanted.any(::has)) askedExact = true
        questions.ask(wanted) { done(wanted.any(::has)) }
    }

    /** A photo or a file for the site's own upload box: the camera, the gallery or the phone's files. */
    fun pickFiles(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams) {
        filesBack?.onReceiveValue(null)
        filesBack = callback
        val images = params.acceptTypes.all { it.isBlank() || it.startsWith("image") }
        if (images && !has(Manifest.permission.CAMERA)) {
            questions.ask(arrayOf(Manifest.permission.CAMERA)) { openChooser(params, camera = has(Manifest.permission.CAMERA)) }
        } else {
            openChooser(params, camera = images)
        }
    }

    private fun openChooser(params: WebChromeClient.FileChooserParams, camera: Boolean) {
        openChooser(params.createIntent().apply {
            if (params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }, camera)
    }

    private fun openChooser(content: Intent, camera: Boolean) {
        photo = null
        val extra = mutableListOf<Intent>()
        if (camera) {
            val dir = File(cacheDir, "camera").apply { mkdirs() }
            dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 86_400_000 }?.forEach { it.delete() }
            val file = File(dir, "photo-${System.currentTimeMillis()}.jpg")
            photo = file
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            extra += Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val pick = Intent.createChooser(content, "ছবি বা ফাইল বাছুন").putExtra(Intent.EXTRA_INITIAL_INTENTS, extra.toTypedArray())
        runCatching { chooser.launch(pick) }.onFailure {
            filesBack?.onReceiveValue(null)
            filesBack = null
        }
    }

    /** A camera photo is several MB; on slow data a 1600px JPEG (about 300 KB) is plenty for a slip or a voucher. */
    private fun shrink(file: File): Uri {
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1
            while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1600) sample *= 2
            val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return@runCatching
            val rotated = Photos.upright(file, bitmap)
            val longest = max(rotated.width, rotated.height)
            val scaled = if (longest > 1600) Bitmap.createScaledBitmap(rotated, rotated.width * 1600 / longest, rotated.height * 1600 / longest, true) else rotated
            file.outputStream().use { scaled.compress(Bitmap.CompressFormat.JPEG, 80, it) }
        }
        return FileProvider.getUriForFile(this, "$packageName.files", file)
    }
}
