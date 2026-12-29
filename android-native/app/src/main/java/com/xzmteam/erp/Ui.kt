package com.xzmteam.erp

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.material3.HorizontalDivider
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.animation.core.animateFloat
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.width
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Place
import androidx.compose.ui.graphics.toArgb
import kotlinx.coroutines.launch
import org.json.JSONObject

private val Green = Color(0xFF0F7A3D)

internal sealed interface Screen {
    data object Login : Screen
    data class Password(val forced: Boolean, val current: String = "") : Screen
    data object Home : Screen
    data class Site(val path: String, val back: Screen = Login) : Screen
    data object Day : Screen
    data class People(val start: String) : Screen
    data object Route : Screen
    data object News : Screen
    data object Here : Screen
    data class Expense(val hub: Int?, val day: String?) : Screen
}

@Composable
fun XzmApp(host: MainActivity) {
    SiteTheme {
        val session = host.session
        // The website's own pages are the app's screens (owner, 28 Dec 2026: "ওয়েবসাইট এর Ui/Ux app দিবে").
        var screen by remember { mutableStateOf<Screen>(if (session.token != null) Screen.Home else Screen.Login) }
        var updateSeen by remember { mutableStateOf(false) }
        var user by remember { mutableStateOf(session.user) }
        var update by remember { mutableStateOf<Update?>(null) }
        var lastLogin by remember { mutableStateOf("") }
        val scope = rememberCoroutineScope()
        // A new version, downloaded inside the app (percent while it comes, -1 when it failed).
        var getting by remember { mutableStateOf<Int?>(null) }
        // "আপডেট খুঁজুন" on the home: says what it found, or why it found nothing (owner, 29 Dec: "আপডেট হয় না").
        var lookSays by remember { mutableStateOf<String?>(null) }
        var loginSays by remember { mutableStateOf<String?>(null) }
        fun lookNow(quiet: Boolean = false) {
            if (!quiet) lookSays = "খুঁজছি…"
            scope.launch {
                val (u, why) = Api.look(test = user?.optString("role") == "super_admin" || session.user?.optString("role") == "super_admin")
                if (u != null) update = u
                if (!quiet) lookSays = when {
                    u?.newer == true -> { updateSeen = false; "নতুন সংস্করণ ${u.version} পাওয়া গেছে, নিচে চাপ দিয়ে বসান।" }
                    why != null -> why
                    else -> "এটাই সবচেয়ে নতুন সংস্করণ।"
                }
            }
        }
        fun getUpdate(u: Update) {
            if (getting != null && getting!! >= 0) return
            if (!Installer.mayInstall(host)) { getting = -2; Installer.askPermission(host); return }
            getting = 0
            scope.launch {
                val apk = Installer.download(host, u) { p -> getting = p }
                if (apk == null) getting = -1 else { getting = null; Installer.install(host, apk) }
            }
        }

        fun signOut() {
            val token = session.token
            host.stopTrack()
            session.clear()
            Shortcuts.update(host, null)
            Offline.forget(host)
            host.getSharedPreferences("last", android.content.Context.MODE_PRIVATE).edit().clear().apply()
            Notices.forget(host)
            Api.clearWebSession()
            user = null
            screen = Screen.Login
            if (token != null) scope.launch { Instant.forget(host, token); Api.logout(token) }
        }

        // The person's picture on the green bar, and the day's money on the home for whoever does the accounts (read again on each visit home).
        SideEffect { Me.face = Me.of(user?.optString("role")) }
        var homeDay by remember { mutableStateOf<JSONObject?>(null) }
        var homeRoute by remember { mutableStateOf<JSONObject?>(null) }
        LaunchedEffect(screen is Screen.Home) { if (screen is Screen.Home && session.token != null) lookNow(quiet = true) }
        LaunchedEffect(user, screen is Screen.Home) {
            val t = session.token
            if (screen is Screen.Home && t != null && "day_sheet.manage" in perms(user) && opens(user, "day-sheet.index")) homeDay = runCatching { Api.day(t, null, null) }.getOrNull() ?: homeDay
            if (screen is Screen.Home && t != null && user?.optString("role") == "rider" && opens(user, "routes.mine")) homeRoute = runCatching { Api.get(t, "/my-route").getJSONObject("data") }.getOrNull() ?: homeRoute
        }
        // A site page's link to a place the app draws itself opens that screen (handover.md 6).
        SideEffect { host.site.onNative = { url -> nativeFor(url, user)?.let { host.site.forget(); screen = it; true } ?: false } }
        // A tapped notification opens its page.
        LaunchedEffect(host.openUrl) {
            host.openUrl?.let { url -> host.site.forget(); screen = nativeFor(url, user) ?: Screen.Site(url, if (session.token != null) Screen.Home else Screen.Login); host.openUrl = null }
        }
        // Signing out on the site's own page signs the app out too.
        DisposableEffect(Unit) {
            host.onSiteLogout = { signOut() }
            onDispose { host.onSiteLogout = null }
        }
        LaunchedEffect(screen) { if (screen !is Screen.Site) host.ready = true }
        val inSite = session.token != null && screen !is Screen.Login && screen !is Screen.Password
        LaunchedEffect(inSite) {
            if (inSite) {
                host.askNotifications()
                session.token?.let { t -> runCatching { Notices.check(host, t) }; runCatching { Instant.start(host, t) } }
                update = Api.update(test = session.user?.optString("role") == "super_admin") ?: update
            }
        }
        // A switched-off account: back to the login page with the site's own words, not a refusal on every screen.
        androidx.compose.runtime.DisposableEffect(Unit) {
            Api.blocked = { says -> if (session.token != null) { signOut(); loginSays = says } }
            onDispose { Api.blocked = null }
        }
        LaunchedEffect(Unit) {
            update = Api.update(test = session.user?.optString("role") == "super_admin")
            val token = session.token ?: return@LaunchedEffect
            runCatching { Api.me(token) }
                .onSuccess { me -> (me.optJSONObject("data") ?: me).let { session.saveUser(it); user = it; Shortcuts.update(host, it) } }
                .onFailure { if ((it as? ApiError)?.status == 401) signOut() else if ((it as? ApiError)?.code == "account_blocked") { signOut(); loginSays = it.message } }
        }

        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).safeDrawingPadding()) {
            val native = screen is Screen.Home || screen is Screen.Day || screen is Screen.Route || screen is Screen.News || screen is Screen.Here
            val lkNow = LocalLk.current
            // The status bar as the screen's top: the site's green over the green bar, the page ground over the home's counter picture.
            LaunchedEffect(screen, lkNow) { host.siteShown = screen is Screen.Site; if (screen !is Screen.Site) host.paintBars((if (screen is Screen.Home || screen is Screen.Login) lkNow.bg else if (lkNow === DarkLk) BarGreenNight else BarGreen).toArgb(), lkNow.card.toArgb()) }
            Column(Modifier.fillMaxSize()) {
                // Between the app's own screens, the next one comes up as the site's pages do (feel.css); a site page appears as it is.
                Box(Modifier.weight(1f)) { androidx.compose.runtime.key(if (screen is Screen.Site) "site" else screen) { Box(Modifier.fillMaxSize().then(if (screen is Screen.Site) Modifier else Modifier.rise())) {
                    when (val s = screen) {
                        Screen.Login -> LoginScreen(
                            onDone = { login, password, result ->
                                lastLogin = login
                                loginSays = null
                                val u = result.getJSONObject("user")
                                session.save(result.getString("token"), u)
                                user = u
                                Shortcuts.update(host, u)
                                host.site.forget()
                                host.startTrack()
                                screen = if (u.optBoolean("must_change_password")) Screen.Site(HOME, Screen.Home) else Screen.Home   // a first-login code is changed on the site's own page, as before
                            },
                            onSite = { screen = Screen.Site("/dashboard") },
                            onForgot = { screen = Screen.Site("/password/forgot", Screen.Login) },
                            says = loginSays,
                        )
                        is Screen.Password -> PasswordScreen(
                            forced = s.forced,
                            current = s.current,
                            token = session.token.orEmpty(),
                            onDone = { new ->
                                if (lastLogin.isNotBlank()) scope.launch { Api.webLogin(lastLogin, new) }
                                user?.put("must_change_password", false)?.let { session.saveUser(it) }
                                screen = Screen.Home
                            },
                            onBack = { if (s.forced) signOut() else screen = Screen.Home },
                        )
                        Screen.Home -> { BackHandler { host.moveTaskToBack(true) }; HomeScreen(
                            user = user,
                            update = update,
                            onOpen = { screen = when { it == "day" -> Screen.Day; it == "route" -> Screen.Route; it == "news" -> Screen.News; it == "here" -> Screen.Here; it == "expense" -> Screen.Expense(null, null); it.startsWith("people:") -> Screen.People(it.removePrefix("people:")); else -> { host.site.forget(); Screen.Site(it, Screen.Home) } } },
                            onPassword = { screen = Screen.Password(false) },
                            onSignOut = ::signOut,
                            onUpdate = { getUpdate(it) },
                            onLook = { Appearance.next(host); host.site.look(Appearance.now) },
                            onLookUpdate = { lookNow() }, lookSays = lookSays,
                            day = homeDay, route = homeRoute,
                        ) }
                        is Screen.Site -> SiteScreen(host, s.path, onHome = {
                            when {
                                session.token == null -> screen = Screen.Login
                                s.back is Screen.Login -> screen = Screen.Home
                                else -> screen = s.back
                            }
                        })
                        Screen.Here -> HereScreen(host, session.token.orEmpty(), user?.optString("role") == "super_admin", onSite = { host.site.forget(); screen = Screen.Site(it, Screen.Here) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
                        is Screen.People -> PeopleScreen(host, session.token.orEmpty(), perms(user), s.start, onSite = { host.site.forget(); screen = Screen.Site(it, s) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
                        Screen.Route -> RouteScreen(host, session.token.orEmpty(), onSite = { host.site.forget(); screen = Screen.Site(it, Screen.Route) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
                        Screen.News -> NewsScreen(session.token.orEmpty(), onOpen = { host.site.forget(); screen = Screen.Site(it, Screen.News) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
                        Screen.Day -> DayScreen(host, session.token.orEmpty(), onSite = { host.site.forget(); screen = Screen.Site(it, Screen.Day) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut, onExpense = { h, d -> screen = Screen.Expense(h, d) })
                        is Screen.Expense -> ExpenseScreen(host, session.token.orEmpty(), s.hub, s.day, onSite = { host.site.forget(); screen = Screen.Site(it, s) }, onBack = { screen = if (s.hub == null && s.day == null) Screen.Home else Screen.Day }, onSignedOut = ::signOut)
                    } } }
                }
                // Hidden while the keyboard is up, so a form keeps the whole screen above it.
                if ((native || (screen is Screen.Site && session.token != null && !host.site.ownMenu)) && WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) == 0) BottomBar(screen, user) { screen = it }
            }
            // A rider: the app's own notice first, then Android's question; and a mark on the screen while it is sent.
            var askTrack by remember { mutableStateOf(false) }
            LaunchedEffect(inSite) { askTrack = inSite && host.isRider() && !host.trackAsked }
            if (askTrack) {
                AlertDialog(
                    onDismissRequest = {},
                    title = { Text("কাজের সময় আপনার লোকেশন") },
                    text = { Text("অ্যাপ খোলা থাকলে প্রতি ৫ মিনিটে আপনার অবস্থান শুধু মালিক (অ্যাডমিন) দেখবেন, শুধু রুটের কাজের জন্য। অ্যাপ বন্ধ বা পেছনে থাকলে পাঠানো হয় না। স্ক্রিনের নিচে চিহ্ন থাকবে।") },
                    confirmButton = { Button(onClick = { askTrack = false; host.agreeTrack(true) }) { Text("অনুমতি দিন") } },
                    dismissButton = { TextButton(onClick = { askTrack = false; host.agreeTrack(false) }) { Text("এখন না") } },
                )
            }
            if (host.tracking && inSite) {
                Text("📍 লোকেশন চালু (কাজের জন্য)", Modifier.align(Alignment.BottomStart).padding(8.dp)
                    .background(LocalLk.current.deep.copy(alpha = .9f), RoundedCornerShape(12.dp)).padding(horizontal = 10.dp, vertical = 4.dp),
                    color = Color.White, fontSize = 12.sp)
            }
            update?.takeIf { it.newer && !it.required && !updateSeen && inSite }?.let { u ->
                Box13(Modifier.align(Alignment.BottomCenter).padding(12.dp), onClick = { getUpdate(u) },
                    color = LocalLk.current.ask, line = LocalLk.current.askLine) {
                    Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        val g = getting
                        val say = when {
                            g == null -> "নতুন সংস্করণ ${u.version}${if (u.test) " (পরীক্ষার)" else ""} এসেছে। চাপ দিয়ে বসান।"
                            g == -2 -> "ফোনের সেটিংসে \"এই উৎস থেকে অ্যাপ বসানো\" চালু করে ফিরে এসে আবার চাপুন।"
                            g < 0 -> Installer.why ?: "নামানো যায়নি। আবার চাপুন, না হলে ব্রাউজারে নামান।"
                            else -> "নামছে… $g%"
                        }
                        Text(say, Modifier.weight(1f), color = LocalLk.current.warn, fontWeight = FontWeight.Medium)
                        // The way out when the app cannot fetch it: the phone's browser passes the hosting's check and keeps going on a slow line.
                        if (g != null && g < 0) TextButton(onClick = { runCatching { host.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(u.url))) } }) { Text("ব্রাউজারে নামান") }
                        else TextButton(onClick = { updateSeen = true }) { Text("পরে") }
                    }
                }
            }
            update?.takeIf { it.required }?.let {
                AlertDialog(
                    onDismissRequest = {},
                    title = { Text("নতুন সংস্করণ লাগবে") },
                    text = { Text("এই অ্যাপটা পুরনো হয়ে গেছে। কাজ চালাতে নতুন সংস্করণ ${it.version} নামিয়ে ইনস্টল করুন।") },
                    confirmButton = { Button(onClick = { getUpdate(it) }) { Text(getting?.takeIf { g -> g >= 0 }?.let { g -> "নামছে… $g%" } ?: "নামান") } },
                )
            }
        }
    }
}

/** The site's home, the first screen of the app. */
const val HOME = "/dashboard"

/** The site's page of every place, without the counter picture of the app's own home (handover.md). */
const val ALL = "/dashboard?all=1"

fun perms(user: JSONObject?): Set<String> =
    user?.optJSONArray("permissions")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit, secret: Boolean = false, type: KeyboardType = KeyboardType.Text, placeholder: Boolean = false) {
    var show by remember { mutableStateOf(false) }
    OutlinedTextField(
        value = value, onValueChange = onChange, singleLine = true, shape = RoundedCornerShape(12.dp),
        label = if (placeholder) null else {
            { Text(label) }
        },
        placeholder = if (placeholder && label.isNotEmpty()) {
            { Text(label) }
        } else null,
        modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else type),
        visualTransformation = if (secret && !show) PasswordVisualTransformation() else VisualTransformation.None,
        trailingIcon = if (secret) {
            { TextButton(onClick = { show = !show }) { Text(if (show) "লুকান" else "দেখান") } }
        } else null,
    )
}

@Composable
private fun Page(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) { content() }
}

@Composable
private fun Wide(text: String, busy: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled && !busy, modifier = Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(12.dp)) {
        if (busy) CircularProgressIndicator(Modifier.height(22.dp), color = Color.White, strokeWidth = 2.dp) else Text(text, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun LoginScreen(onDone: (String, String, JSONObject) -> Unit, onSite: () -> Unit, onForgot: () -> Unit, says: String? = null) {
    val lk = LocalLk.current
    var login by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf(says) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding()) {
        // The login page of the site: the hub's counter, and the card over its foot.
        Box(Modifier.fillMaxWidth().aspectRatio(1170f / 877f)) {
            Image(painterResource(R.drawable.front_tall), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            Driving(Modifier.fillMaxSize())
        }
        Box13(Modifier.padding(horizontal = 16.dp).offset(y = (-34).dp)) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Image(painterResource(R.drawable.logo), null, Modifier.size(52.dp))
                    Column {
                        Text("XZM TEAM", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = lk.ink)
                        Text("কর্মীদের লগইন", color = lk.muted)
                    }
                }
                Text("মোবাইল নম্বর অথবা ইমেইল", fontWeight = FontWeight.Bold, color = lk.ink)
                Field("01XXXXXXXXX", login, { login = it }, type = KeyboardType.Email, placeholder = true)
                Text("পাসওয়ার্ড", fontWeight = FontWeight.Bold, color = lk.ink)
                Field("", password, { password = it }, secret = true, placeholder = true)
                error?.let { Text(it, color = lk.bad) }
                MainButton(if (busy) "লগইন হচ্ছে…" else "লগইন  ›", enabled = !busy && login.isNotBlank() && password.isNotBlank()) {
                    busy = true; error = null
                    scope.launch {
                        runCatching { Api.login(login.trim(), password) }
                            .onSuccess { result ->
                                Api.clearWebSession()   // the site's pages follow whoever signs in here, never an earlier person
                                Api.webLogin(login.trim(), password)
                                onDone(login.trim(), password, result)
                            }
                            .onFailure { error = it.message }
                        busy = false
                    }
                }
                TextButton(onClick = onForgot, modifier = Modifier.fillMaxWidth()) { Text("পাসওয়ার্ড ভুলে গেছেন?", color = lk.deep, fontWeight = FontWeight.Bold) }
            }
        }
        TextButton(onClick = onSite, modifier = Modifier.fillMaxWidth().offset(y = (-24).dp)) { Text("লগইন ছাড়া সাইটের পাতায় যান", color = lk.muted) }
        if (BuildConfig.TEST_APP) Text("এটা পরীক্ষার অ্যাপ (XZM TEST), কিন্তু আসল সাইটের সাথে চলে: এখানে যা জমা দেবেন, তা আসল হিসাবে যাবে।",
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).offset(y = (-18).dp), color = lk.warn, fontSize = 13.sp, textAlign = TextAlign.Center)
        Text("XZM TEAM ${BuildConfig.VERSION_NAME}", Modifier.fillMaxWidth().padding(bottom = 16.dp), color = lk.muted, fontSize = 12.sp, textAlign = TextAlign.Center)
    }
}

@Composable
private fun PasswordScreen(forced: Boolean, current: String, token: String, onDone: (String) -> Unit, onBack: () -> Unit) {
    var now by remember { mutableStateOf(current) }
    var new by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    Page {
        Text("নতুন পাসওয়ার্ড", fontSize = 24.sp, fontWeight = FontWeight.Bold)
        if (forced) Text("ম্যানেজারের দেওয়া কোড দিয়ে ঢুকেছেন। কাজ শুরুর আগে নিজের একটা পাসওয়ার্ড দিন।")
        if (!forced || current.isBlank()) Field("এখনকার পাসওয়ার্ড বা কোড", now, { now = it }, secret = true)
        Field("নতুন পাসওয়ার্ড", new, { new = it }, secret = true)
        Field("নতুন পাসওয়ার্ড আবার", again, { again = it }, secret = true)
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Wide("পাসওয়ার্ড রাখুন", busy, enabled = now.isNotBlank() && new.isNotBlank()) {
            if (new != again) { error = "দুই জায়গায় নতুন পাসওয়ার্ড একই হয়নি।"; return@Wide }
            busy = true; error = null
            scope.launch {
                runCatching { Api.changePassword(token, now, new) }.onSuccess { onDone(new) }.onFailure { error = it.message }
                busy = false
            }
        }
        TextButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) { Text(if (forced) "লগআউট" else "ফিরে যান") }
    }
}

@Composable
internal fun HomeScreen(user: JSONObject?, update: Update?, onOpen: (String) -> Unit, onPassword: () -> Unit, onSignOut: () -> Unit, onUpdate: (Update) -> Unit, onLook: () -> Unit = {}, day: JSONObject? = null, onLookUpdate: () -> Unit = {}, lookSays: String? = null, route: JSONObject? = null) {
    val lk = LocalLk.current
    val perms = perms(user)
    val hub = user?.optJSONObject("hub")?.optString("name")?.takeIf { it.isNotBlank() }
    val zone = user?.optJSONObject("zone")?.optString("name")?.takeIf { it.isNotBlank() }
    // The owner and a zone: their own home (owner, 29 Dec: "ফিল ভাই না"): the road world, live figures, what waits on them.
    if (user?.optString("role") in setOf("super_admin", "zonal_manager")) { OwnerHome(user, update, day, onOpen, onPassword, onSignOut, onUpdate, onLook, onLookUpdate, lookSays); return }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        HomeHero(user)
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            update?.takeIf { it.newer }?.let { u ->
                Box13(onClick = { onUpdate(u) }, color = lk.ask, line = lk.askLine) {
                    Text("নতুন সংস্করণ ${u.version} এসেছে। চাপ দিয়ে নামান।", Modifier.padding(14.dp), color = lk.warn, fontWeight = FontWeight.Medium)
                }
            }
            // A rider, driver or helper: the site's own big buttons first (আজকের ট্রিপ, আমার অটো, তেলের স্লিপ...), the main one on top.
            val mine = user?.optJSONArray("home")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty().filter { it.optString("key") != "profile" }
            // The urgent work first: the site's main buttons (today's trip, my auto) as wide boxes on top; the rest below.
            // A panel the owner has not given any work yet (29 Dec: every panel starts empty, work is given one by one).
            if (user?.optJSONArray("pages")?.length() == 0) Box13(color = lk.ask, line = lk.askLine) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("আপনার প্যানেলে এখনো কোনো কাজ দেওয়া হয়নি", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = lk.warn)
                    Text("মালিক কাজ দিলে এখানেই দেখাবে। অ্যাপ আবার খুললেই নতুন কাজ আসবে।", fontSize = 14.sp, color = lk.ink)
                }
            }
            if (user?.optString("role") == "rider" && opens(user, "routes.mine")) RouteBox(route) { onOpen("route") }
            mine.filter { it.optBoolean("main") }.forEach { b ->
                val key = b.optString("key")
                Box13(onClick = { onOpen(when (key) { "route" -> "route"; "expense" -> "expense"; else -> b.optString("path") }) }, line = lk.accent) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Pic(homePic(key), 56)
                        Column(Modifier.weight(1f).padding(start = 12.dp)) {
                            Text(b.optString("label"), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = lk.ink)
                            Text(b.optString("sub"), fontSize = 14.sp, color = lk.muted)
                        }
                        Text("›", fontSize = 26.sp, color = lk.on, fontWeight = FontWeight.Bold)
                    }
                }
            }
            // The day's money at a glance for whoever does the accounts: one hub's sum, or every hub's for the owner and a zone.
            day?.let { d -> ManagerDay(d, onOpen) }
            // One box of places, none that the bottom bar has (হিসাব, হাজিরা, খবর, রুট, সব কাজ): the day's questions first, then the person's own.
            val work = buildList {
                add(TileItem("আজকের কাজ", R.drawable.o_clock, "অপেক্ষায় থাকা কাজ") { onOpen("/dashboard?today=1") })
                mine.filter { !it.optBoolean("main") && !(it.optString("key") == "route" && user?.optString("role") == "rider") }.forEach { b ->
                    val key = b.optString("key")
                    add(TileItem(b.optString("label"), homePic(key), b.optString("sub").takeIf { it.isNotBlank() }) {
                        onOpen(when (key) { "route" -> "route"; "expense" -> "expense"; else -> b.optString("path") })
                    })
                }
                if (mine.isEmpty()) {
                    if ("employees.view" in perms && opens(user, "employees.index")) add(TileItem("কর্মী", R.drawable.o_team) { onOpen("people:staff") })
                    if (("exits.request" in perms || "exits.approve" in perms) && opens(user, "exits.index")) add(TileItem("চাকরি ছাড়া", R.drawable.p_staff) { onOpen("people:exits") })
                    if (perms.any { it in setOf("demands.request", "demands.manage", "candidates.create") } && opens(user, "demands.index")) add(TileItem("লোক চাই", R.drawable.o_megaphone) { onOpen("people:demands") })
                    if ("expenses.submit" in perms && opens(user, "expenses.index")) add(TileItem("খরচ", R.drawable.o_bills, "রসিদসহ") { onOpen("expense") })
                }
                if (("requisitions.create" in perms || "requisitions.manage" in perms) && opens(user, "requisitions.index")) add(TileItem("রিকুইজিশন", R.drawable.o_upload, "জিনিস চাই") { onOpen("/requisitions") })
                if ("vehicles.manage" in perms && opens(user, "autos.index")) add(TileItem("গাড়ি", R.drawable.v_auto, "অটো ও গাড়ি") { onOpen("/autos") })
                if ("day_sheet.manage" in perms && opens(user, "day-sheet.index")) add(TileItem("খোরাকি", R.drawable.o_mybill, "দলের বিল") { onOpen("/day-sheet#staff") })
            }
            Tiles("আপনার কাজ", work)
            HomeFoot(onLook, onPassword, onSignOut, onLookUpdate, lookSays)
        }
    }
}

/** The bottom bar of the app's own screens, like the site's bottom menu: its main places for this person. */
@Composable
internal fun BottomBar(now: Screen, user: JSONObject?, go: (Screen) -> Unit) {
    // As the site's bottom menu (look.css, shop.css): the card colour, a thin line on top, the site's small pictures,
    // and the open place in the deep green with a 4dp bar along its top, square, no pill.
    val lk = LocalLk.current
    val perms = perms(user)
    val dark = lk === DarkLk
    val items = buildList<Triple<String, Int, Screen>> {
        add(Triple("হোম", R.drawable.n_b_hub, Screen.Home))
        if ("day_sheet.manage" in perms && opens(user, "day-sheet.index")) add(Triple("হিসাব", R.drawable.n_o_sheet, Screen.Day))
        if (user?.optString("role") == "rider" && opens(user, "routes.mine")) add(Triple("রুট", R.drawable.n_o_mapboard, Screen.Route))
        if (opens(user, "here.index")) add(Triple("হাজিরা", R.drawable.n_o_clock, Screen.Here))
        add(Triple("খবর", R.drawable.n_o_bell, Screen.News))
        add(Triple("সব কাজ", R.drawable.n_o_gear, Screen.Site(ALL, Screen.Home)))
    }
    Column(Modifier.fillMaxWidth().background(lk.card)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(lk.line))
        Row(Modifier.fillMaxWidth()) {
            items.forEach { (label, pic, to) ->
                val on = now == to || (now is Screen.Site && to is Screen.Site)   // on a site page "সব কাজ" is lit
                val tint = if (on) (if (dark) lk.on else lk.deep) else lk.muted
                Column(
                    Modifier.weight(1f).heightIn(min = 62.dp).clickable { if (!on) go(to) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(Modifier.fillMaxWidth().height(4.dp).background(if (on) lk.accent else Color.Transparent))
                    androidx.compose.foundation.Image(painterResource(pic), null, Modifier.padding(top = 5.dp).size(30.dp))
                    Text(label, fontSize = 13.sp, maxLines = 1, color = tint, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal, modifier = Modifier.padding(bottom = 5.dp))
                }
            }
        }
    }
}

/** A site address that has its own screen in the app. */
private fun nativeFor(url: String, user: JSONObject?): Screen? = when (android.net.Uri.parse(url).path?.trimEnd('/')) {
    "/dashboard", "" -> if (android.net.Uri.parse(url).getQueryParameter("all") != null) null else Screen.Home   // ?all=1: the site's page of every place
    "/day-sheet" -> if ("day_sheet.manage" in perms(user)) Screen.Day else null
    "/here" -> Screen.Here
    "/my-route" -> if (user?.optString("role") == "rider") Screen.Route else null
    else -> null
}

/** Bangla digits, as the site writes numbers. */
fun bn(s: String) = s.map { if (it in '0'..'9') '০' + (it - '0') else it }.joinToString("")

@Composable
private fun SiteScreen(host: MainActivity, path: String, onHome: () -> Unit) {
    var loading by remember { mutableStateOf(true) }
    var offline by remember { mutableStateOf(false) }
    val page = host.site
    DisposableEffect(page) {
        page.onState = { l, o -> loading = l; offline = o; if (!l) host.ready = true }
        onDispose { page.onState = { _, _ -> } }
    }
    LaunchedEffect(path) { if (page.asked != path) { page.asked = path; page.open(path) } }
    // The phone's back: first an open sheet or the account menu on the page closes (the site's xzmBack), then the page before.
    BackHandler { page.view.evaluateJavascript("window.xzmBack?xzmBack():false") { r -> if (r != "true") { if (page.view.canGoBack()) page.view.goBack() else onHome() } } }
    DisposableEffect(page) { page.onBack = { if (page.view.canGoBack()) page.view.goBack() else onHome() }; onDispose { page.onBack = {} } }
    // Back online: the page comes back by itself.
    DisposableEffect(offline) {
        val cm = host.getSystemService(android.net.ConnectivityManager::class.java)
        val cb = object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: android.net.Network) { host.runOnUiThread { if (offline) { offline = false; page.view.reload() } } }
        }
        if (offline && cm != null) runCatching { cm.registerDefaultNetworkCallback(cb) }
        onDispose { if (offline && cm != null) runCatching { cm.unregisterNetworkCallback(cb) } }
    }
    Column(Modifier.fillMaxSize()) {
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp)) else Spacer(Modifier.height(2.dp))
        Box(Modifier.weight(1f)) {
            AndroidView(factory = { (page.view.parent as? android.view.ViewGroup)?.removeView(page.view); page.view }, modifier = Modifier.fillMaxSize())
            if (offline) {
                Column(
                    Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(24.dp),
                    verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("ইন্টারনেট সংযোগ নেই", fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    Text("মোবাইল ডেটা বা Wi-Fi চালু করে আবার চেষ্টা করুন।", Modifier.padding(vertical = 12.dp))
                    Wide("আবার চেষ্টা করুন") { offline = false; page.view.reload() }
                }
            }
        }
    }
}

/** The picture of one of the field home's buttons, from the app's own set. */
private fun homePic(key: String): Int = when (key) {
    "route" -> R.drawable.o_mapboard
    "trips" -> R.drawable.v_van
    "auto" -> R.drawable.v_auto
    "vehicle_parts" -> R.drawable.o_tools
    "expense" -> R.drawable.o_bills
    "fuel" -> R.drawable.o_fuel
    "khata" -> R.drawable.o_sheet
    "bills" -> R.drawable.o_mybill
    "attendance_month" -> R.drawable.o_clock
    "recruit" -> R.drawable.o_megaphone
    "my_people" -> R.drawable.o_team
    else -> R.drawable.o_desk
}

/** The day's money on the home: what goes to the bank and how far the day is; for more than one hub, how many gave the day in. */
@Composable
private fun DayGlance(d: JSONObject, onOpen: () -> Unit) {
    val lk = LocalLk.current
    val sums = d.optJSONObject("sums") ?: return
    val (says, big) = bigSum(sums)
    val all = d.optJSONArray("all")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()
    val stops = d.optJSONArray("stops")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()
    Box13(onClick = onOpen) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Pic(R.drawable.o_wallet, 46)
                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                    Text(if (all.isNotEmpty()) "আজ সব হাব" else "আজকের হিসাব", fontWeight = FontWeight.Bold, fontSize = 17.sp, color = lk.ink)
                    Text(if (all.isNotEmpty()) bn("${all.count { it.optBoolean("sent") }}/${all.size}") + " হাব জমা দিয়েছে"
                        else bn("${stops.size}টার ${stops.count { it.optBoolean("done") }}টা হয়েছে"), fontSize = 14.sp, color = lk.muted)
                }
                Text("›", fontSize = 26.sp, color = lk.on, fontWeight = FontWeight.Bold)
            }
            if (all.isNotEmpty()) {
                val left = all.sumOf { it.optDouble("due") }
                if (left > 0) CountTaka(left) { Text("$it ব্যাংকে যায়নি", Modifier.padding(top = 6.dp), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = lk.bad) }
                else Text("জমা দেওয়া সব টাকা ব্যাংকে গেছে", Modifier.padding(top = 6.dp), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = lk.on)
            } else CountTaka(big) { Text("$says  $it", Modifier.padding(top = 6.dp), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = lk.ink) }
        }
    }
}

/** For pictures drawn without a phone: where along the road the van stands (0 to 1), in place of moving. */
internal var stillAt: Float? = null

/**
 * The site's road world (login, ui3d.css), as the top of the owner's home: a sky that runs into the page, two clouds passing, the
 * hub by the road, and a van and a motorbike driving down their lanes of that road, fading in at one end and out at the other.
 * Without movement (power saver, animations off) they stand still in the middle of the road.
 */
@Composable
private fun RoadWorld(modifier: Modifier) {
    val still = stillAt
    val motion = LocalMotion.current && still == null
    val lk = LocalLk.current
    val night = lk === DarkLk
    var van = 0f; var moto = 0f
    // Only a moving world runs a clock: a still one (power saver, animations off, pictures) draws once and rests.
    if (motion) {
        val t = androidx.compose.animation.core.rememberInfiniteTransition(label = "world")
        fun loop(ms: Int) = androidx.compose.animation.core.infiniteRepeatable<Float>(androidx.compose.animation.core.tween(ms, easing = androidx.compose.animation.core.LinearEasing))
        van = t.animateFloat(0f, 1f, loop(9000), label = "van").value
        moto = t.animateFloat(0.5f, 1.5f, loop(6500), label = "moto").value
    }
    Box(modifier.background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(lk.bg, if (night) Color(0xFF1E2C4C) else Color(0xFFCDE9FB), lk.bg, lk.bg))).clipToBounds()) {
        androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxSize()) {
            val w = maxWidth
            val gh = w * (669f / 1080f)
            val top = maxHeight - gh * 0.92f  // the picture's foot below the grass's tip is empty: let it hang off
            Image(painterResource(R.drawable.m_road), null, Modifier.fillMaxWidth().height(gh).offset(y = top), contentScale = ContentScale.FillBounds)
            // The middle of each lane, in the picture's pixels (1080 by 669): the van's lane by the hub, the bike's nearer to us.
            @Composable fun drive(pic: Int, at: Float, from: Pair<Float, Float>, size: Float) {
                val k = at % 1f
                val x = from.first + 520f * (0.08f + 0.84f * k)
                val y = from.second + 260f * (0.08f + 0.84f * k)
                val fade = ((minOf(k, 1f - k)) / 0.12f).coerceIn(0f, 1f)
                Image(painterResource(pic), null, Modifier.size(w * size)
                    .offset(x = w * (x / 1080f) - w * size * 0.5f, y = top + gh * (y / 669f) - w * size * 0.78f)
                    .graphicsLayer { alpha = fade })
            }
            drive(R.drawable.m_van, if (motion) van else still ?: 0.3f, 236f to 222f, 0.19f)
            drive(R.drawable.m_moto, if (motion) moto else still?.let { it + 0.45f } ?: 0.78f, 190f to 296f, 0.14f)
        }
    }
}

/** One of the owner's three live figures: a number that counts up, and what it is. */
@Composable
internal fun LiveFigure(value: String, says: String, modifier: Modifier, tone: Color) {
    val lk = LocalLk.current
    Box13(modifier) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 10.dp)) {
            Text(value, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = tone, maxLines = 1)
            Text(says, fontSize = 13.sp, color = lk.muted, maxLines = 2, lineHeight = 16.sp)
        }
    }
}

/**
 * The owner's and a zone's home: who they are and the day on top of the road world; three figures that count up (hubs given in, hubs
 * still to give in, money not yet in the bank); then what waits on them, hub by hub, each opening that hub; then their places, none
 * that the bottom bar already has, and no empty cell.
 */
@Composable
private fun OwnerHome(user: JSONObject?, update: Update?, day: JSONObject?, onOpen: (String) -> Unit, onPassword: () -> Unit, onSignOut: () -> Unit,
                      onUpdate: (Update) -> Unit, onLook: () -> Unit, onLookUpdate: () -> Unit, lookSays: String?) {
    val lk = LocalLk.current
    val perms = perms(user)
    val all = day?.optJSONArray("all")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()
    val sent = all.count { it.optBoolean("sent") }
    val left = all.sumOf { it.optDouble("due") }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        HomeHero(user)
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            update?.takeIf { it.newer }?.let { u ->
                Box13(onClick = { onUpdate(u) }, color = lk.ask, line = lk.askLine) {
                    Text("নতুন সংস্করণ ${u.version} এসেছে। চাপ দিয়ে নামান।", Modifier.padding(14.dp), color = lk.warn, fontWeight = FontWeight.Medium)
                }
            }
            if (day == null) Box13 { Text("আজকের হিসাব আনছি…", Modifier.padding(14.dp), color = lk.muted) }
            else {
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    val m = Modifier.weight(1f).fillMaxHeight()
                    CountTaka(sent.toDouble()) { LiveFigure(bn(it.removePrefix("৳")) + "/" + bn("${all.size}"), "হাব আজ জমা দিয়েছে", m.rise(0), lk.on) }
                    CountTaka((all.size - sent).toDouble()) { LiveFigure(bn(it.removePrefix("৳")), "হাব জমা দেয়নি", m.rise(1), if (all.size - sent > 0) lk.warn else lk.on) }
                    CountTaka(left) { LiveFigure(it, "জমা দেওয়া টাকা, ব্যাংকে যায়নি", m.rise(2), if (left > 0) lk.bad else lk.on) }
                }
                // What waits on the owner, hub by hub: money still in a hub first, then hubs that have not given the day in.
                val waits = all.filter { it.optDouble("due") > 0 || !it.optBoolean("sent") }.sortedByDescending { it.optDouble("due") }
                Box13(Modifier.rise(3)) {
                    Column(Modifier.padding(vertical = 6.dp)) {
                        Text("আপনার অপেক্ষায়", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), fontWeight = FontWeight.Bold, fontSize = 16.sp, color = lk.ink)
                        if (waits.isEmpty()) Text("সব হাব আজ জমা দিয়েছে, আর জমা দেওয়া সব টাকা ব্যাংকে গেছে।", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), color = lk.on)
                        waits.take(3).forEach { h ->
                            HorizontalDivider(color = lk.line)
                            Row(Modifier.fillMaxWidth().clickable { onOpen("/day-sheet?hub=${h.getInt("id")}") }.padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                                Pic(R.drawable.b_hub, 34)
                                Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                    Text(h.getString("name"), fontWeight = FontWeight.SemiBold, color = lk.ink, fontSize = 15.sp, maxLines = 1)
                                    if (!h.optBoolean("sent")) Text("আজকের হিসাব জমা হয়নি", fontSize = 13.sp, color = lk.warn, maxLines = 1)
                                    h.optDouble("due").takeIf { it > 0 }?.let { Text(taka(it) + " ব্যাংকে যায়নি" + if (h.optInt("days") > 1) ", " + bn("${h.optInt("days")}") + " দিনের" else "", fontSize = 13.sp, color = lk.bad, fontWeight = FontWeight.SemiBold, maxLines = 1) }
                                }
                                Text("›", fontSize = 22.sp, color = lk.muted)
                            }
                        }
                        if (waits.size > 3) {
                            HorizontalDivider(color = lk.line)
                            Row(Modifier.fillMaxWidth().clickable { onOpen("day") }.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("আরও ${bn("${waits.size - 3}")}টা হাব বাকি, সব দেখুন", Modifier.weight(1f), color = lk.on, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                                Text("›", fontSize = 22.sp, color = lk.on)
                            }
                        }
                    }
                }
            }
            // Places the bottom bar does not have; filled three to a row.
            val places = buildList {
                add(TileItem("আজকের কাজ", R.drawable.o_clock) { onOpen("/dashboard?today=1") })
                if ("employees.view" in perms && opens(user, "employees.index")) add(TileItem("কর্মী", R.drawable.o_team) { onOpen("people:staff") })
                if (("exits.request" in perms || "exits.approve" in perms) && opens(user, "exits.index")) add(TileItem("চাকরি ছাড়া", R.drawable.p_staff) { onOpen("people:exits") })
                if (perms.any { it in setOf("demands.request", "demands.manage", "candidates.create") } && opens(user, "demands.index")) add(TileItem("লোক চাই", R.drawable.o_megaphone) { onOpen("people:demands") })
                if (("requisitions.create" in perms || "requisitions.manage" in perms) && opens(user, "requisitions.index")) add(TileItem("রিকুইজিশন", R.drawable.o_upload) { onOpen("/requisitions") })
                if ("vehicles.manage" in perms && opens(user, "autos.index")) add(TileItem("গাড়ি", R.drawable.v_auto) { onOpen("/autos") })
            }
            Tiles("আপনার কাজ", places)
            HomeFoot(onLook, onPassword, onSignOut, onLookUpdate, lookSays)
        }
    }
}

private fun bnToday(): String = java.time.LocalDate.now().let { d ->
    bn("${d.dayOfMonth}") + " " + listOf("জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর")[d.monthValue - 1]
}

/** The top of every home: the road world, and in its sky who this is (name; role and place) and the day. */
@Composable
private fun HomeHero(user: JSONObject?) {
    val lk = LocalLk.current
    val place = user?.optJSONObject("hub")?.optString("name")?.takeIf { it.isNotBlank() } ?: user?.optJSONObject("zone")?.optString("name")?.takeIf { it.isNotBlank() }?.let { "$it জোন" }
    Box(Modifier.fillMaxWidth().aspectRatio(1080f / 690f)) {
        RoadWorld(Modifier.fillMaxSize())
        // Kept to the empty sky left of the hub's roof: one line each, cut short rather than running into the picture.
        Column(Modifier.fillMaxWidth(0.40f).padding(start = 16.dp, top = 14.dp)) {
            val cut = androidx.compose.ui.text.style.TextOverflow.Ellipsis
            Text(user?.optString("name").orEmpty(), fontSize = 20.sp, fontWeight = FontWeight.Bold, color = lk.ink, maxLines = 1, overflow = cut, lineHeight = 24.sp)
            user?.optString("role_label")?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 14.sp, color = lk.muted, maxLines = 1, overflow = cut, lineHeight = 18.sp) }
            place?.let { Text(it, fontSize = 13.sp, color = lk.on, fontWeight = FontWeight.Medium, maxLines = 1, overflow = cut, lineHeight = 17.sp) }
        }
        Text(bnToday(), Modifier.align(Alignment.TopEnd).padding(top = 14.dp, end = 14.dp).background(lk.deep, RoundedCornerShape(12.dp)).padding(horizontal = 11.dp, vertical = 5.dp),
            color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** The foot of every home: colour, password and sign out in one small row; then the version and its check for an update. */
@Composable
private fun HomeFoot(onLook: () -> Unit, onPassword: () -> Unit, onSignOut: () -> Unit, onLookUpdate: () -> Unit, lookSays: String?) {
    val lk = LocalLk.current
    Box13 {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            listOf("রং: ${Appearance.label}" to onLook, "পাসওয়ার্ড" to onPassword, "লগআউট" to onSignOut).forEachIndexed { i, (t, go) ->
                if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(lk.line))
                Text(t, Modifier.weight(1f).clickable(onClick = go).padding(vertical = 13.dp), color = if (i == 2) lk.bad else lk.ink, fontSize = 14.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
    }
    Box13(onClick = onLookUpdate) {
        Column(Modifier.fillMaxWidth().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("${stringResource(R.string.app_name)} ${BuildConfig.VERSION_NAME} · আপডেট খুঁজুন", fontSize = 14.sp, color = lk.on, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
            lookSays?.let { Text(it, fontSize = 13.sp, color = lk.muted, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 4.dp)) }
        }
    }
}

/** A hub manager's day in three figures and what is still to do, from the day's own answer (the same as Daily Accounts). */
@Composable
private fun ManagerDay(d: JSONObject, onOpen: (String) -> Unit) {
    val lk = LocalLk.current
    val sums = d.optJSONObject("sums") ?: return
    val stops = d.optJSONArray("stops")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()
    val missing = d.optJSONArray("missing")?.let { a -> (0 until a.length()).map { a.getString(it) } }.orEmpty()
    val sent = !d.isNull("sent_at") && d.optString("sent_at").isNotBlank()
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        val m = Modifier.weight(1f).fillMaxHeight()
        // Two figures, room enough for lakh: what goes to the bank today, and how far the day's account has come.
        CountTaka(sums.optDouble("bank")) { LiveFigure(it, "আজ ব্যাংকে যাবে", Modifier.weight(1.5f).fillMaxHeight().rise(0), lk.on) }
        LiveFigure(bn("${stops.count { it.optBoolean("done") }}/${stops.size}"), "হিসাবের ধাপ হয়েছে", m.rise(1), if (sent) lk.on else lk.warn)
    }
    Box13(Modifier.rise(3)) {
        Column(Modifier.padding(vertical = 6.dp)) {
            Text("আপনার অপেক্ষায়", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), fontWeight = FontWeight.Bold, fontSize = 16.sp, color = lk.ink)
            if (sent) Text("আজকের হিসাব জমা দেওয়া হয়েছে।", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), color = lk.on)
            else if (missing.isEmpty()) Text("সব ধাপ হয়েছে, এখন হিসাব জমা দিন।", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), color = lk.on)
            missing.take(3).forEach { m ->
                HorizontalDivider(color = lk.line)
                Row(Modifier.fillMaxWidth().clickable { onOpen("day") }.padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(m, Modifier.weight(1f), color = lk.warn, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 2)
                    Text("›", fontSize = 22.sp, color = lk.muted)
                }
            }
            if (missing.size > 3) {
                HorizontalDivider(color = lk.line)
                Text("আরও ${bn("${missing.size - 3}")}টা বাকি, দিনের হিসাবে দেখুন", Modifier.fillMaxWidth().clickable { onOpen("day") }.padding(horizontal = 14.dp, vertical = 12.dp), color = lk.on, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** A rider's today, as the driver's trip box: the areas in order, the parcels and the way; opens today's route. */
@Composable
private fun RouteBox(r: JSONObject?, onClick: () -> Unit) {
    val lk = LocalLk.current
    val stops = r?.optJSONArray("stops")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()
    Box13(Modifier.rise(0), onClick = onClick, line = lk.accent) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Pic(R.drawable.o_mapboard, 56)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text("আজকের রুট", fontWeight = FontWeight.Bold, fontSize = 18.sp, color = lk.ink)
                Text(when {
                    r == null -> "কোন এলাকা আগে, রাস্তা ও পার্সেল"
                    stops.isEmpty() -> "আজ এখনো এলাকা দেওয়া হয়নি"
                    else -> listOfNotNull(bn("${stops.size}") + "টা এলাকা", "পার্সেল " + bn("${r.optInt("parcels")}"),
                        r.optString("km").takeIf { it.isNotBlank() && it != "null" }?.let { "পথ " + bn(it) }).joinToString(" · ")
                }, fontSize = 14.sp, color = lk.muted)
                stops.firstOrNull()?.let { Text("প্রথমে: " + it.optString("name"), fontSize = 14.sp, color = lk.on, fontWeight = FontWeight.Medium, maxLines = 1) }
            }
            Text("›", fontSize = 26.sp, color = lk.on, fontWeight = FontWeight.Bold)
        }
    }
}

/**
 * Whether the site lets this person open a page now (its config/pages.php key): the permission, less what the owner closed
 * for the role or the person. A site that does not say yet (older) leaves everything as the permissions have it.
 */
internal fun opens(user: JSONObject?, page: String): Boolean =
    user?.optJSONArray("pages")?.let { a -> (0 until a.length()).any { a.optString(it) == page } } ?: true

