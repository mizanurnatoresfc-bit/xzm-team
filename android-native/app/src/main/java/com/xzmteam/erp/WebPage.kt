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
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue

/** navigator.share and links that save a file made in the page (blob:, data:), handed to the app. */
private const val HELPER = """(function(){if(window.__xzm||!window.XzmApp)return;window.__xzm=1;
try{var st=document.createElement('style');st.textContent="html:not([data-shell]) :is(.bottomnav,.shop-burger,.foot,[data-install]){display:none!important}html:not([data-shell]){--nav-h:0px}";(document.head||document.documentElement).appendChild(st)}catch(e){}
try{var K='xzm.appearance.v2';localStorage.setItem(K,XzmApp.look());var si=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){si.apply(this,arguments);if(this===localStorage&&k===K)try{XzmApp.setLook(String(v))}catch(e){}}}catch(e){}
function b64(b){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){ok(String(r.result).split(',')[1]||'')};r.onerror=no;r.readAsDataURL(b)})}
navigator.canShare=function(){return true};
navigator.share=function(d){d=d||{};var fs=Array.prototype.slice.call(d.files||[]);return Promise.all(fs.map(function(f){return b64(f).then(function(x){return{name:f.name||'picture.png',type:f.type||'image/png',data:x}})})).then(function(files){XzmApp.share(JSON.stringify({text:d.text||'',title:d.title||'',url:d.url||'',files:files}))})};
document.addEventListener('submit',function(e){var f=e.target;if(f&&f.action&&/\/logout(\?|$)/.test(f.action))XzmApp.out()},true);
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;if(!a)return;var h=a.href||'';if(h.indexOf('blob:')!==0&&h.indexOf('data:')!==0)return;e.preventDefault();fetch(h).then(function(r){return r.blob()}).then(function(b){return b64(b).then(function(x){XzmApp.save(a.getAttribute('download')||'file',b.type||'application/octet-stream',x)})})},true);
})();"""

/**
 * Android feel on the site's own pages (owner, 28 Dec 2026: "andorid এর ফিল নেই কেন"): the site's look stays, and the
 * app adds a ripple and a small buzz on taps, no text selection on buttons and menus, a slide between pages with the
 * top and bottom bars standing still, and the phone's status and navigation bars in the colours of the page's own bars.
 */
private const val FEEL = """(function(){if(window.__xzmFeel)return;window.__xzmFeel=1;var d=document.documentElement;d.classList.add('is-app','in-android');
var st=document.createElement('style');st.textContent="html.in-android{-webkit-tap-highlight-color:transparent}html.in-android :is(a,button,summary,.btn,.bottomnav,.topbar,label){-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}.xz-rw{position:absolute;inset:0;overflow:hidden;border-radius:inherit;pointer-events:none;z-index:0}.xz-rip{position:absolute;border-radius:50%;background:currentColor;opacity:.18;transform:scale(0);animation:xzr .45s ease-out forwards}@keyframes xzr{to{transform:scale(1);opacity:0}}html.in-android :is(button,.btn,.bottomnav a):active{transform:scale(.97);transition:transform .08s}html.in-android :is([data-install],[data-push]){display:none!important}@view-transition{navigation:auto}.topbar{view-transition-name:xz-top}.bottomnav{view-transition-name:xz-bot}::view-transition-group(xz-top),::view-transition-group(xz-bot),::view-transition-old(xz-top),::view-transition-new(xz-top),::view-transition-old(xz-bot),::view-transition-new(xz-bot){animation:none}::view-transition-old(root){animation:xzo .16s ease-in both}::view-transition-new(root){animation:xzi .22s ease-out both}@keyframes xzo{to{opacity:0;transform:translateX(-5%)}}@keyframes xzi{from{opacity:0;transform:translateX(5%)}}@media (prefers-reduced-motion:reduce){::view-transition-old(root),::view-transition-new(root){animation:none}}";d.appendChild(st);
document.addEventListener('pointerdown',function(e){var t=e.target&&e.target.closest?e.target.closest('a,button,summary,.btn,[role=button]'):null;if(!t)return;var r=t.getBoundingClientRect();if(r.width>700||r.height>220)return;if(getComputedStyle(t).position==='static')t.style.position='relative';var w=document.createElement('span');w.className='xz-rw';var s=document.createElement('span');s.className='xz-rip';var z=Math.max(r.width,r.height)*2.2;s.style.width=s.style.height=z+'px';s.style.left=(e.clientX-r.left-z/2)+'px';s.style.top=(e.clientY-r.top-z/2)+'px';w.appendChild(s);t.appendChild(w);setTimeout(function(){w.remove()},500)},{passive:true});
document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('.bottomnav a,button,.btn,summary,[role=button]'):null;if(t&&window.XzmApp&&XzmApp.tick)XzmApp.tick()},true);
function bg(el){if(!el)return '';var c=getComputedStyle(el);if(c.display==='none')return '';var v=c.backgroundColor;return /rgba\(.*,\s*0\)$/.test(v)||v==='transparent'?'':v}
function bars(){try{var b=bg(document.body)||bg(d);XzmApp.bars(bg(document.querySelector('.topbar'))||b,bg(document.querySelector('.bottomnav'))||b)}catch(e){}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bars);else bars();addEventListener('load',bars);
new MutationObserver(bars).observe(d,{attributes:true,attributeFilter:['data-appearance','data-theme','class']});
window.print=function(){XzmApp.print(document.title||'XZM TEAM')};
try{var cb={writeText:function(t){XzmApp.copy(String(t));return Promise.resolve()},readText:function(){return Promise.reject(new Error('no'))}};Object.defineProperty(navigator,'clipboard',{value:cb,configurable:true})}catch(e){}
document.addEventListener('copy',function(){try{var t=String(getSelection()||'');if(t)XzmApp.copy(t)}catch(e){}});
})();"""

/** The pages that are not native yet: the site itself, signed in with the same cookies. */
@SuppressLint("SetJavaScriptEnabled")
/** The app's own site: xzmteam.com and its subdomains for XZM TEAM (not the staging one); only test.xzmteam.com for XZM TEST. */
fun ownHost(h: String?): Boolean = if (Uri.parse(BuildConfig.SITE).host == "test.xzmteam.com") h == "test.xzmteam.com"
    else h == "xzmteam.com" || (h?.endsWith(".xzmteam.com") == true && h != "test.xzmteam.com")

private val origins = if (Uri.parse(BuildConfig.SITE).host == "test.xzmteam.com") setOf("https://test.xzmteam.com") else setOf("https://xzmteam.com", "https://*.xzmteam.com")

class SitePage(private val host: MainActivity) {
    var onState: (loading: Boolean, offline: Boolean) -> Unit = { _, _ -> }

    /** A link to a page the app has its own screen for (exactly /dashboard, /here, /my-route or /day-sheet, no query or #part): true when the app opened it. */
    var onNative: (String) -> Boolean = { false }

    /** The site's up arrow on a page with nothing behind it (XzmApp.back): what the phone's back does there. */
    var onBack: () -> Unit = {}

    /** The app always draws the one bottom bar; a site page that is not yet marked data-shell has its own menu hidden by the app (handover.md 07:12Z). */
    val ownMenu = false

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
        // XzmShell/1: this build draws its own bottom bar over site pages, so the site leaves its own menu out (handover.md, 29 Dec).
        settings.userAgentString = settings.userAgentString + " XZMTeamApp/" + BuildConfig.VERSION_NAME + " XzmShell/1"
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        overScrollMode = android.view.View.OVER_SCROLL_NEVER   // the site pulls down to refresh itself
        isHapticFeedbackEnabled = true
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        addJavascriptInterface(Bridge(), "XzmApp")
        if (androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT)) {
            androidx.webkit.WebViewCompat.addDocumentStartJavaScript(this, HELPER, origins)
            androidx.webkit.WebViewCompat.addDocumentStartJavaScript(this, FEEL, origins)
        }
        webViewClient = Client()
        webChromeClient = Chrome()
        setDownloadListener { url, agent, disposition, mime, _ -> download(url, agent, disposition, mime) }
    }

    fun open(path: String) = view.loadUrl(if (path.startsWith("http")) path else BuildConfig.SITE + path)

    /** After the native screens changed something, the site's copy of a page must not be the old one. */
    fun forget() { asked = null }

    /** The app's light or dark pick, told to the site page already open (the site repaints on its own storage event). */
    fun look(mode: String) = view.evaluateJavascript("try{localStorage.setItem('xzm.appearance.v2','$mode');window.dispatchEvent(new StorageEvent('storage',{key:'xzm.appearance.v2'}))}catch(e){}", null)

    private fun isSite(uri: Uri) = uri.scheme == "https" && ownHost(uri.host)

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (isSite(uri) && uri.path?.trimEnd('/') == "/get-app") { host.onGetApp(); return true }   // already in the app
            if (!request.isRedirect && isSite(uri) && uri.query == null && uri.fragment == null && uri.path?.trimEnd('/') in setOf("/dashboard", "/here", "/my-route", "/day-sheet") && onNative(uri.toString())) return true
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
            if (url != null && isSite(Uri.parse(url))) { view.evaluateJavascript(HELPER, null); view.evaluateJavascript(FEEL, null); host.keepPage(url) }   // older WebViews: after the page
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

        /** A short tap buzz, the phone's own (it follows the phone's touch-vibration setting). */
        @android.webkit.JavascriptInterface
        fun tick() = host.runOnUiThread { view.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP) }

        /** The status bar takes the page's top bar's colour; the navigation bar the app's own bottom bar's, which stands under every site page. */
        @android.webkit.JavascriptInterface
        fun bars(top: String, bottom: String) = host.runOnUiThread {
            if (view.url?.let { isSite(Uri.parse(it)) } == true) {
                val night = Appearance.now == "dark" || (Appearance.now == "system" && (host.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES)
                host.paintBars(top, if (ownMenu) bottom else if (night) "#18213A" else "#FFFFFF")
            }
        }

        @android.webkit.JavascriptInterface
        fun back() = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) onBack() }

        /** The site's "প্রিন্ট / PDF" buttons: Android's own print, where "Save as PDF" is one of the printers. */
        @android.webkit.JavascriptInterface
        fun print(title: String) = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.printPage(view, title) }

        /** Copy buttons: the phone's own clipboard. */
        @android.webkit.JavascriptInterface
        fun copy(text: String) = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.copyText(text) }

        /** Light, dark or the phone's: the app's pick, which the site's own switch also changes. */
        @android.webkit.JavascriptInterface
        fun look(): String = Appearance.now

        @android.webkit.JavascriptInterface
        fun setLook(v: String) = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) Appearance.pick(v, host) }

        @android.webkit.JavascriptInterface
        fun out() = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.onSiteLogout?.invoke() }

        @android.webkit.JavascriptInterface
        fun save(name: String, mime: String, b64: String) = host.runOnUiThread { if (view.url?.let { isSite(Uri.parse(it)) } == true) host.saveFile(name, mime, b64) }
    }

    private fun download(url: String, agent: String, disposition: String?, mime: String?) {
        val uri = Uri.parse(url)
        if (!isSite(uri)) return
        if (url.contains("/download/") && url.endsWith(".apk")) {   // the app's own update: downloaded and installed from inside the app
            host.installFrom(url)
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
