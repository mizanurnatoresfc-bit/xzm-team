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
import android.webkit.WebChromeClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import androidx.lifecycle.lifecycleScope
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File
import kotlin.math.max

class MainActivity : ComponentActivity() {
    lateinit var site: SitePage
        private set
    lateinit var session: Session
        private set

    private var filesBack: ValueCallback<Array<Uri>>? = null
    private var photoBack: ((File?) -> Unit)? = null
    private var photo: File? = null
    private var afterPermission: ((Map<String, Boolean>) -> Unit)? = null

    private val chooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        photoBack?.let { done ->
            photoBack = null
            val picked = result.data?.data?.takeIf { result.resultCode == RESULT_OK }
            val shot = photo?.takeIf { result.resultCode == RESULT_OK && it.length() > 0 }
            done(
                when {
                    picked != null -> runCatching { copy(picked) }.getOrNull()
                    shot != null -> shot.also { shrink(it) }
                    else -> null
                }
            )
            return@registerForActivityResult
        }
        val back = filesBack ?: return@registerForActivityResult
        filesBack = null
        val picked = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            ?: result.data?.clipData?.let { clip -> Array(clip.itemCount) { clip.getItemAt(it).uri } }
        val shot = photo?.takeIf { result.resultCode == RESULT_OK && it.length() > 0 }
        back.onReceiveValue(
            when {
                !picked.isNullOrEmpty() -> picked
                shot != null -> arrayOf(shrink(shot))
                else -> null
            }
        )
    }

    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        afterPermission?.invoke(granted)
        afterPermission = null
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
        openUrl = intent?.let(::pageOf) ?: lastPage()
        setContent { XzmApp(this) }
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

    /** A rider's location is being sent now (the mark on the screen shows it). */
    var tracking by androidx.compose.runtime.mutableStateOf(false)
    private var trackJob: kotlinx.coroutines.Job? = null

    /** The rider said yes in the app's own notice (kept), before Android's own question. */
    val trackAgreed get() = getSharedPreferences("track", MODE_PRIVATE).getBoolean("yes", false)

    fun agreeTrack(yes: Boolean) {
        getSharedPreferences("track", MODE_PRIVATE).edit().putBoolean("yes", yes).putBoolean("asked", true).apply()
        if (yes) {
            afterPermission = { startTrack() }
            permissions.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }

    val trackAsked get() = getSharedPreferences("track", MODE_PRIVATE).getBoolean("asked", false)

    fun isRider() = session.token != null && session.user?.optString("role") == "rider"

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

    /** Set by the screens: what the app does when the site's own "লগআউট" is pressed. */
    var onSiteLogout: (() -> Unit)? = null

    /** Whether a site page is the screen now: only then may the page colour the phone's bars (a page loading out of sight must not). */
    var siteShown = false

    /** A notification that was tapped: the page it is about. */
    var openUrl by androidx.compose.runtime.mutableStateOf<String?>(null)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        pageOf(intent)?.let { openUrl = it }
    }

    /** The page a notification, an icon shortcut or a xzmteam.com link (from WhatsApp, SMS, mail) asks for. */
    private fun pageOf(intent: Intent): String? {
        intent.getStringExtra("open")?.let { return it }
        val u = intent.data ?: return null
        if (intent.action != Intent.ACTION_VIEW || u.scheme != "https" || !ownHost(u.host)) return null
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

    /** The site's get-app page, opened inside the app: say so instead of offering the old app. */
    var onGetApp: () -> Unit = {
        android.widget.Toast.makeText(this, "আপনি নতুন অ্যাপেই আছেন (${BuildConfig.VERSION_NAME})। নতুন সংস্করণ এলে অ্যাপের নিচে জানানো হবে।", android.widget.Toast.LENGTH_LONG).show()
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
        if (listOf("/login", "/logout", "/password", "/get-app", "/download").any { path.startsWith(it) }) return
        getSharedPreferences("last", MODE_PRIVATE).edit().putString("page", path + (u.encodedQuery?.let { "?$it" } ?: "")).putLong("at", System.currentTimeMillis()).apply()
    }

    /** Android 13 and later ask once whether the app may show notifications. */
    fun askNotifications() {
        if (android.os.Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) {
            afterPermission = { }
            permissions.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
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
            send.type = if (uris.isEmpty()) "text/plain" else "image/*"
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

    fun askLocation(done: (Boolean) -> Unit) {
        val wanted = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (wanted.any(::has)) return done(true)
        afterPermission = { g -> done(g.values.any { it }) }
        permissions.launch(wanted)
    }

    /** A photo or a file for the site's own upload box: the camera, the gallery or the phone's files. */
    fun pickFiles(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams) {
        filesBack?.onReceiveValue(null)
        filesBack = callback
        val images = params.acceptTypes.all { it.isBlank() || it.startsWith("image") }
        if (images && !has(Manifest.permission.CAMERA)) {
            afterPermission = { openChooser(params, camera = it[Manifest.permission.CAMERA] == true) }
            permissions.launch(arrayOf(Manifest.permission.CAMERA))
        } else {
            openChooser(params, camera = images)
        }
    }

    /** A photo for the app's own screens (a bank slip): from the camera or the gallery, shrunk, as a file to send. */
    fun pickPhoto(done: (File?) -> Unit) {
        filesBack?.onReceiveValue(null)
        filesBack = null
        photoBack = done
        val open = { camera: Boolean -> openChooser(Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE), camera) }
        if (!has(Manifest.permission.CAMERA)) {
            afterPermission = { open(it[Manifest.permission.CAMERA] == true) }
            permissions.launch(arrayOf(Manifest.permission.CAMERA))
        } else open(true)
    }

    private fun copy(uri: Uri): File {
        val dir = File(cacheDir, "camera").apply { mkdirs() }
        val file = File(dir, "pick-${System.currentTimeMillis()}.jpg")
        contentResolver.openInputStream(uri)!!.use { input -> file.outputStream().use { input.copyTo(it) } }
        shrink(file)
        return file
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
            photoBack?.invoke(null)
            photoBack = null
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
