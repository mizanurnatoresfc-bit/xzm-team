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
try{var K='xzm.appearance.v2';localStorage.setItem(K,XzmApp.look());var si=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){si.apply(this,arguments);if(this===localStorage&&k===K)try{XzmApp.setLook(String(v))}catch(e){}}}catch(e){}
function b64(b){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){ok(String(r.result).split(',')[1]||'')};r.onerror=no;r.readAsDataURL(b)})}
var sn=0,sw={};navigator.canShare=function(){return true};
navigator.share=function(d){d=d||{};var fs=Array.prototype.slice.call(d.files||[]);return Promise.all(fs.map(function(f){return b64(f).then(function(x){return{name:f.name||'picture.png',type:f.type||'image/png',data:x}})})).then(function(files){return new Promise(function(ok,no){var id=String(++sn);sw[id]=[ok,no];XzmApp.share(id,JSON.stringify({text:d.text||'',title:d.title||'',url:d.url||'',files:files}))})})};
window.__xzmShared=function(id,how){var w=sw[id];if(!w)return;delete sw[id];if(how==='done')w[0]();else w[1](new DOMException(how,how==='cancel'?'AbortError':'NotAllowedError'))};
document.addEventListener('submit',function(e){var f=e.target;if(f&&f.action&&/\/logout(\?|$)/.test(f.action))XzmApp.out()},true);
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;if(!a)return;var h=a.href||'';if(h.indexOf('blob:')!==0&&h.indexOf('data:')!==0)return;e.preventDefault();fetch(h).then(function(r){return r.blob()}).then(function(b){return b64(b).then(function(x){XzmApp.save(a.getAttribute('download')||'file',b.type||'application/octet-stream',x)})})},true);
})();"""

/**
 * Android feel on the site's own pages (owner, 28 Dec 2026: "andorid এর ফিল নেই কেন"): the site's look stays, and the
 * app adds a ripple and a small buzz on taps, no text selection on buttons and menus, a slide between pages with the
 * top and bottom bars standing still, and the phone's status and navigation bars in the colours of the page's own bars.
 * It is asked for before the page has any element, so it waits for the first one.
 */
private const val FEEL = """(function go(){var d=document.documentElement;if(!d){new MutationObserver(function(m,o){if(document.documentElement){o.disconnect();go()}}).observe(document,{childList:true});return}if(window.__xzmFeel)return;window.__xzmFeel=1;d.classList.add('is-app','in-android');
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

private val origins = if (BuildConfig.DEMO_SITE.isEmpty()) setOf("https://xzmteam.com", "https://*.xzmteam.com") else setOf(BuildConfig.DEMO_SITE)

/**
 * The app is the site itself (owner, 29 Dec 2026: web first, no page made twice): every page and its menu come from the site, and this
 * gives them what a browser can not: the camera and files, GPS, Wi-Fi, the share sheet, saving, printing, the clipboard and updates.
 */
@SuppressLint("SetJavaScriptEnabled")
class SitePage(private val host: MainActivity) {
    var onState: (loading: Boolean, offline: Boolean) -> Unit = { _, _ -> }

    /** The site's address answered without a certificate the phone trusts: the phone's date is wrong, or a public Wi-Fi stands between. Such a page is never opened. */
    var unsafe = false; private set
    private var wanted: String? = null

    /** The page that did not come, once more. */
    fun again() {
        unsafe = false
        val url = wanted ?: view.url
        if (url != null && Links.isSite(url)) view.loadUrl(url) else open(HOME)
    }

    /** A page of the site stands in the main frame now: only then does the bridge answer. Read from the bridge's own thread. */
    @Volatile private var ours = false

    val view: WebView = WebView(host).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.setGeolocationEnabled(true)
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.mediaPlaybackRequiresUserGesture = true
        settings.allowFileAccess = false
        settings.userAgentString = settings.userAgentString + " XZMTeamApp/" + BuildConfig.VERSION_NAME   // the site gives the app its token by this mark
        settings.setSupportZoom(true)   // two fingers: small print and papers can be read
        settings.builtInZoomControls = true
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

    /** The page now asked for is the new beginning: what was before it is not behind it any more (the phone's back, MainActivity.back). */
    private var fresh = false
    /** Not while a new beginning is still on its way: a quick second back would lead to the page just left. */
    fun canGoBack() = !fresh && view.canGoBack()
    fun start(page: String) { fresh = true; open(page) }

    /** A page of the site, by its path or its whole address; anything else opens the home (a notification or another app may ask for anything). */
    fun open(page: String) {
        val url = if (page.startsWith("/")) BuildConfig.SITE + page else page
        view.loadUrl(if (Links.isSite(url)) url else BuildConfig.SITE + HOME)
    }

    private fun isSite(uri: Uri) = Links.isSite(uri.toString())

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (isSite(uri) && uri.path?.trimEnd('/') == "/get-app") { host.onGetApp(); return true }   // already in the app
            if (isSite(uri)) return false
            // Calls, WhatsApp, maps and every other site open in their own apps, as the Capacitor app did.
            try {
                host.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(host, "এই লিংক খোলার মতো অ্যাপ ফোনে নেই।", Toast.LENGTH_SHORT).show()
            }
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { ours = Links.isSite(url); onState(true, false) }
        /** The new page stands: what was before it goes now, not when its last picture has come (a slow net). */
        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) { if (fresh) view.post { fresh = false; view.clearHistory() } }

        override fun onPageFinished(view: WebView, url: String?) {
            CookieManager.getInstance().flush()
            if (url != null && Links.isSite(url)) { view.evaluateJavascript(HELPER, null); view.evaluateJavascript(FEEL, null); host.keepPage(url) }   // older WebViews: after the page
            if (!unsafe) wanted = null
            onState(false, unsafe)
        }

        /** An old phone out of memory drops the page's own process: a new page then, not a crash of the app. */
        override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean { host.recreate(); return true }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) { if (request.method == "GET") wanted = request.url.toString(); onState(false, true) }
        }

        override fun onReceivedSslError(view: WebView, handler: android.webkit.SslErrorHandler, error: android.net.http.SslError) {
            handler.cancel()   // never past it; without a word the page would only stay white
            if (Links.isSite(error.url)) { unsafe = true; wanted = error.url.takeIf { it.substringAfterLast('/').none { c -> c == '.' } } ?: wanted; onState(false, true) }
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            host.pickFiles(callback, params)
            return true
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            if (!Links.isSite(origin.trimEnd('/'))) return callback.invoke(origin, false, false)
            host.askLocation { granted -> callback.invoke(origin, granted, false) }
        }
    }

    /** What the site's pages ask of the phone that a WebView cannot do itself: the share sheet, and saving files they made. */
    private inner class Bridge {
        private fun page(go: () -> Unit) = host.runOnUiThread { if (Links.isSite(view.url)) go() }

        @android.webkit.JavascriptInterface
        fun share(id: String, json: String) = page { host.shareFiles(id, json) }

        /** What the page holds while the camera or the gallery is open ("" : nothing any more). See [Held]. */
        @android.webkit.JavascriptInterface
        fun hold(json: String) { if (ours) host.held.keep(json) }

        /** What this page held when Android closed the app behind the camera, once. */
        @android.webkit.JavascriptInterface
        fun held(page: String): String = if (ours) host.held.give(page) else ""

        /** The picture taken meanwhile: [{name, type, data}], once. "[]" while it is not ready; the app calls xzmPhoto() then. */
        @android.webkit.JavascriptInterface
        fun heldPhoto(): String = if (ours) host.heldPhoto() else "[]"

        /** The day's accounts as the page shows them, to read without a net ("" : none). */
        @android.webkit.JavascriptInterface
        fun keepDay(json: String) { if (ours) LastDay.keep(host, json) }

        /** A short tap buzz, the phone's own (it follows the phone's touch-vibration setting). */
        @android.webkit.JavascriptInterface
        fun tick() = host.runOnUiThread { view.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP) }

        /** The phone's bars take the colours of the page's own top bar and bottom menu. */
        @android.webkit.JavascriptInterface
        fun bars(top: String, bottom: String) = page { host.paintBars(top, bottom) }

        /** Is the app linked to this person? If not, the page fetches a token and gives it to link() (public/js/app-link.js). */
        @android.webkit.JavascriptInterface
        fun linked(user: String): Boolean = ours && host.session.token != null && host.session.user?.optString("id") == user

        @android.webkit.JavascriptInterface
        fun link(json: String) = page { host.link(json) }

        @android.webkit.JavascriptInterface
        fun device(): String = "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}".take(100)

        /** {"bssid","ssid"} of the Wi-Fi the phone is on, or {}. */
        @android.webkit.JavascriptInterface
        fun wifi(): String = if (ours) Wifi.now(host).toString() else "{}"

        /** The site's "প্রিন্ট / PDF" buttons: Android's own print, where "Save as PDF" is one of the printers. */
        @android.webkit.JavascriptInterface
        fun print(title: String) = page { host.printPage(view, title) }

        /** Copy buttons: the phone's own clipboard. */
        @android.webkit.JavascriptInterface
        fun copy(text: String) = page { host.copyText(text) }

        /** Light, dark or the phone's: the app's pick, which the site's own switch also changes. */
        @android.webkit.JavascriptInterface
        fun look(): String = Appearance.now

        @android.webkit.JavascriptInterface
        fun setLook(v: String) = page { Appearance.pick(v, host) }

        @android.webkit.JavascriptInterface
        fun out() = page { host.signedOut() }

        @android.webkit.JavascriptInterface
        fun save(name: String, mime: String, b64: String) = page { host.saveFile(name, mime, b64) }
    }

    private fun download(url: String, agent: String, disposition: String?, mime: String?) {
        val uri = Uri.parse(url)
        if (!isSite(uri)) return
        if (url.contains("/download/") && url.endsWith(".apk")) {   // the app's own update: downloaded and installed from inside the app
            host.installFrom(url)
            return
        }
        val name = FileNames.of(disposition, url, android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime?.substringBefore(';')?.trim()))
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
        runCatching { (host.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req) }
            .onSuccess { host.downloading(it, name) }.onFailure { host.say("নামানো যায়নি: $name। আবার চেষ্টা করুন।") }
    }
}
