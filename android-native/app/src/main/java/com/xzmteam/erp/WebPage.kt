package com.xzmteam.erp

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Environment
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast

/** navigator.share and links that save a file made in the page (blob:, data:), handed to the app. */
private const val HELPER = """(function(){if(window.__xzm||!window.XzmApp)return;window.__xzm=1;
function b64(b){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){ok(String(r.result).split(',')[1]||'')};r.onerror=no;r.readAsDataURL(b)})}
navigator.canShare=function(){return true};
navigator.share=function(d){d=d||{};var fs=Array.prototype.slice.call(d.files||[]);return Promise.all(fs.map(function(f){return b64(f).then(function(x){return{name:f.name||'picture.png',type:f.type||'image/png',data:x}})})).then(function(files){XzmApp.share(JSON.stringify({text:d.text||'',title:d.title||'',url:d.url||'',files:files}))})};
document.addEventListener('submit',function(e){var f=e.target;if(f&&f.action&&/\/logout(\?|$)/.test(f.action))XzmApp.out()},true);
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;if(!a)return;var h=a.href||'';if(h.indexOf('blob:')!==0&&h.indexOf('data:')!==0)return;e.preventDefault();fetch(h).then(function(r){return r.blob()}).then(function(b){return b64(b).then(function(x){XzmApp.save(a.getAttribute('download')||'file',b.type||'application/octet-stream',x)})})},true);
})();"""

/** The pages that are not native yet: the site itself, signed in with the same cookies. */
@SuppressLint("SetJavaScriptEnabled")
class SitePage(private val host: MainActivity) {
    var onState: (loading: Boolean, offline: Boolean) -> Unit = { _, _ -> }

    /** The page last asked for by a native screen; the same one again keeps where the person was on it. */
    var asked: String? = null

    val view: WebView = WebView(host).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.setGeolocationEnabled(true)
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.mediaPlaybackRequiresUserGesture = true
        settings.allowFileAccess = false
        settings.userAgentString = settings.userAgentString + " XZMTeamApp/" + BuildConfig.VERSION_NAME
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        addJavascriptInterface(Bridge(), "XzmApp")
        if (androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT)) {
            androidx.webkit.WebViewCompat.addDocumentStartJavaScript(this, HELPER, setOf("https://xzmteam.com", "https://*.xzmteam.com"))
        }
        webViewClient = Client()
        webChromeClient = Chrome()
        setDownloadListener { url, agent, disposition, mime, _ -> download(url, agent, disposition, mime) }
    }

    fun open(path: String) = view.loadUrl(if (path.startsWith("http")) path else BuildConfig.SITE + path)

    /** After the native screens changed something, the site's copy of a page must not be the old one. */
    fun forget() { asked = null }

    private fun isSite(uri: Uri) = uri.scheme == "https" && (uri.host == "xzmteam.com" || uri.host?.endsWith(".xzmteam.com") == true)

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (isSite(uri)) return false
            // Calls, WhatsApp, maps and every other site open in their own apps, as the Capacitor app did.
            try {
                host.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(host, "এই লিংক খোলার মতো অ্যাপ ফোনে নেই।", Toast.LENGTH_SHORT).show()
            }
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = onState(true, false)
        override fun onPageFinished(view: WebView, url: String?) {
            CookieManager.getInstance().flush()
            if (url != null && isSite(Uri.parse(url))) view.evaluateJavascript(HELPER, null)   // older WebViews: after the page
            onState(false, false)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) onState(false, true)
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            host.pickFiles(callback, params)
            return true
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            val ours = runCatching { isSite(Uri.parse(origin)) }.getOrDefault(false)
            if (!ours) return callback.invoke(origin, false, false)
            host.askLocation { granted -> callback.invoke(origin, granted, false) }
        }
    }

    /** What the site's pages ask of the phone that a WebView cannot do itself: the share sheet, and saving files they made. */
    private inner class Bridge {
        @android.webkit.JavascriptInterface
        fun share(json: String) = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.shareFiles(json) }

        @android.webkit.JavascriptInterface
        fun out() = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.onSiteLogout?.invoke() }

        @android.webkit.JavascriptInterface
        fun save(name: String, mime: String, b64: String) = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.saveFile(name, mime, b64) }
    }

    private fun download(url: String, agent: String, disposition: String?, mime: String?) {
        val uri = Uri.parse(url)
        if (!isSite(uri)) return
        if (url.contains("/download/") && url.endsWith(".apk")) {   // the app's own update goes through the phone's browser, which can install it
            host.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        val name = URLUtil.guessFileName(url, disposition, mime)
        val req = DownloadManager.Request(uri)
            .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
            .addRequestHeader("User-Agent", agent)
            .setMimeType(mime)
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .apply {
                // Android 10 and later need no permission for Downloads; older phones keep it in the app's own folder.
                if (android.os.Build.VERSION.SDK_INT >= 29) setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                else setDestinationInExternalFilesDir(host, Environment.DIRECTORY_DOWNLOADS, name)
            }
        (host.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
        Toast.makeText(host, "নামানো হচ্ছে: $name", Toast.LENGTH_SHORT).show()
    }
}
