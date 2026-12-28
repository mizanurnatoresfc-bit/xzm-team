package com.xzmteam.erp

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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        session = Session(this)
        site = SitePage(this)
        Api.init(this)
        Api.passCheck = ::passCheck
        setContent { XzmApp(this) }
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
