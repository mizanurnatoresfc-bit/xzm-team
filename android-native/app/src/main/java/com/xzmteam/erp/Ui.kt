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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.launch
import org.json.JSONObject

private val Green = Color(0xFF0F7A3D)

private sealed interface Screen {
    data object Login : Screen
    data class Password(val forced: Boolean, val current: String = "") : Screen
    data object Home : Screen
    data class Site(val path: String, val back: Screen = Home) : Screen
    data object Day : Screen
    data class People(val start: String) : Screen
    data object Route : Screen
}

@Composable
fun XzmApp(host: MainActivity) {
    val dark = isSystemInDarkTheme()
    val colors = if (dark) darkColorScheme(primary = Color(0xFF34A86A), background = Color(0xFF0D1512), surface = Color(0xFF15201B))
    else lightColorScheme(primary = Green, background = Color(0xFFF4F7F5), surface = Color.White)
    MaterialTheme(colorScheme = colors) {
        val session = host.session
        var screen by remember { mutableStateOf<Screen>(if (session.token != null) Screen.Home else Screen.Login) }
        var user by remember { mutableStateOf(session.user) }
        var update by remember { mutableStateOf<Update?>(null) }
        var lastLogin by remember { mutableStateOf("") }
        val scope = rememberCoroutineScope()

        fun signOut() {
            val token = session.token
            session.clear()
            Api.clearWebSession()
            user = null
            screen = Screen.Login
            if (token != null) scope.launch { Api.logout(token) }
        }

        LaunchedEffect(Unit) {
            update = Api.update()
            val token = session.token ?: return@LaunchedEffect
            runCatching { Api.me(token) }
                .onSuccess { me -> (me.optJSONObject("data") ?: me).let { session.saveUser(it); user = it } }
                .onFailure { if ((it as? ApiError)?.status == 401 || (it as? ApiError)?.code == "account_blocked") signOut() }
        }

        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).safeDrawingPadding()) {
            when (val s = screen) {
                Screen.Login -> LoginScreen(
                    onDone = { login, password, result ->
                        lastLogin = login
                        val u = result.getJSONObject("user")
                        session.save(result.getString("token"), u)
                        user = u
                        screen = if (u.optBoolean("must_change_password")) Screen.Password(true, password) else Screen.Home
                    },
                    onSite = { screen = Screen.Site("/dashboard") },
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
                Screen.Home -> HomeScreen(
                    user = user,
                    update = update,
                    onOpen = { screen = when { it == "day" -> Screen.Day; it == "route" -> Screen.Route; it.startsWith("people:") -> Screen.People(it.removePrefix("people:")); else -> Screen.Site(it) } },
                    onPassword = { screen = Screen.Password(false) },
                    onSignOut = ::signOut,
                    onUpdate = { host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE + "/get-app"))) },
                )
                is Screen.Site -> SiteScreen(host, s.path, onHome = { screen = if (session.token == null) Screen.Login else s.back })
                is Screen.People -> PeopleScreen(host, session.token.orEmpty(), perms(user), s.start, onSite = { host.site.forget(); screen = Screen.Site(it, s) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
                Screen.Route -> RouteScreen(host, session.token.orEmpty(), onSite = { host.site.forget(); screen = Screen.Site(it, Screen.Route) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
                Screen.Day -> DayScreen(host, session.token.orEmpty(), onSite = { host.site.forget(); screen = Screen.Site(it, Screen.Day) }, onHome = { screen = Screen.Home }, onSignedOut = ::signOut)
            }
            update?.takeIf { it.required }?.let {
                AlertDialog(
                    onDismissRequest = {},
                    title = { Text("নতুন সংস্করণ লাগবে") },
                    text = { Text("এই অ্যাপটা পুরনো হয়ে গেছে। কাজ চালাতে নতুন সংস্করণ ${it.version} নামিয়ে ইনস্টল করুন।") },
                    confirmButton = { Button(onClick = { host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE + "/get-app"))) }) { Text("নামান") } },
                )
            }
        }
    }
}

fun perms(user: JSONObject?): Set<String> =
    user?.optJSONArray("permissions")?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit, secret: Boolean = false, type: KeyboardType = KeyboardType.Text) {
    var show by remember { mutableStateOf(false) }
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(label) }, singleLine = true,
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
    Button(onClick = onClick, enabled = enabled && !busy, modifier = Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(26.dp)) {
        if (busy) CircularProgressIndicator(Modifier.height(22.dp), color = Color.White, strokeWidth = 2.dp) else Text(text, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun LoginScreen(onDone: (String, String, JSONObject) -> Unit, onSite: () -> Unit) {
    var login by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Page {
        Spacer(Modifier.height(24.dp))
        Text("XZM TEAM", fontSize = 30.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        Text("আপনার মোবাইল নম্বর বা ইমেইল আর পাসওয়ার্ড দিয়ে লগইন করুন।", color = MaterialTheme.colorScheme.onBackground.copy(alpha = .7f))
        Field("মোবাইল / ইমেইল", login, { login = it }, type = KeyboardType.Email)
        Field("পাসওয়ার্ড", password, { password = it }, secret = true)
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Wide("লগইন", busy, enabled = login.isNotBlank() && password.isNotBlank()) {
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
        TextButton(onClick = onSite, modifier = Modifier.fillMaxWidth()) { Text("লগইন ছাড়া সাইটের পাতায় যান") }
        Text("পাসওয়ার্ড ভুলে গেলে সাইটের লগইন পাতা থেকে নতুন কোড চাইতে পারেন।", fontSize = 13.sp, color = MaterialTheme.colorScheme.onBackground.copy(alpha = .6f))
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
private fun HomeScreen(user: JSONObject?, update: Update?, onOpen: (String) -> Unit, onPassword: () -> Unit, onSignOut: () -> Unit, onUpdate: (Update) -> Unit) {
    Page {
        Text("XZM TEAM", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(user?.optString("name").orEmpty().ifBlank { "স্বাগতম" }, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                val where = listOfNotNull(
                    user?.optString("role_label")?.takeIf { it.isNotBlank() },
                    user?.optJSONObject("hub")?.optString("name") ?: user?.optJSONObject("zone")?.optString("name"),
                ).joinToString(" · ")
                if (where.isNotBlank()) Text(where, color = MaterialTheme.colorScheme.onSurface.copy(alpha = .7f))
            }
        }
        update?.takeIf { it.newer }?.let { u ->
            Card(Modifier.fillMaxWidth().clickable { onUpdate(u) }, colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF4D6))) {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("নতুন সংস্করণ ${u.version} এসেছে। চাপ দিয়ে নামান।", Modifier.weight(1f), color = Color(0xFF5B4300))
                }
            }
        }
        val perms = perms(user)
        if ("day_sheet.manage" in perms) {
            Card(
                Modifier.fillMaxWidth().clickable { onOpen("day") },
                colors = CardDefaults.cardColors(containerColor = Color(0xFF0B5A2C)),
            ) {
                Column(Modifier.padding(20.dp)) {
                    Text("দিনের হিসাব", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    Text("রিপোর্ট, ক্যাশ পেমেন্ট, ব্যাংক জমা আর জমা দেওয়া", color = Color.White.copy(alpha = .85f))
                }
            }
        }
        if (user?.optString("role") == "rider") {
            Card(Modifier.fillMaxWidth().clickable { onOpen("route") }, colors = CardDefaults.cardColors(containerColor = Color(0xFF0B5A2C))) {
                Column(Modifier.padding(20.dp)) {
                    Text("আজকের রুট", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                    Text("আজকের এলাকা ক্রম ধরে, Google Maps-এ রাস্তা", color = Color.White.copy(alpha = .85f))
                }
            }
        }
        val people = buildList {
            if ("employees.view" in perms) add("staff" to "কর্মী")
            if ("exits.request" in perms || "exits.approve" in perms) add("exits" to "চাকরি ছাড়া")
            if (perms.any { it in setOf("demands.request", "demands.manage", "candidates.create") }) add("demands" to "লোক চাই")
        }
        if (people.isNotEmpty()) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                people.forEach { (key, name) ->
                    Card(Modifier.weight(1f).height(64.dp).clickable { onOpen("people:$key") }, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(name, fontWeight = FontWeight.Bold) }
                    }
                }
            }
        }
        Card(
            Modifier.fillMaxWidth().clickable { onOpen("/dashboard") },
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primary),
        ) {
            Column(Modifier.padding(20.dp)) {
                Text("কাজের পাতা খুলুন", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text("হিসাব, কর্মী, নিয়োগ আর সব কাজ", color = Color.White.copy(alpha = .85f))
            }
        }
        OutlinedButton(onClick = onPassword, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("পাসওয়ার্ড বদলান") }
        OutlinedButton(onClick = onSignOut, modifier = Modifier.fillMaxWidth().height(48.dp), colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text("লগআউট") }
        Text("সংস্করণ ${BuildConfig.VERSION_NAME}", fontSize = 12.sp, color = MaterialTheme.colorScheme.onBackground.copy(alpha = .5f))
    }
}

@Composable
private fun SiteScreen(host: MainActivity, path: String, onHome: () -> Unit) {
    var loading by remember { mutableStateOf(true) }
    var offline by remember { mutableStateOf(false) }
    val page = host.site
    DisposableEffect(page) {
        page.onState = { l, o -> loading = l; offline = o }
        onDispose { page.onState = { _, _ -> } }
    }
    LaunchedEffect(path) { if (page.asked != path) { page.asked = path; page.open(path) } }
    BackHandler { if (page.view.canGoBack()) page.view.goBack() else onHome() }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(44.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onHome) { Text("‹ হোম", fontWeight = FontWeight.Bold) }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = { page.view.reload() }) { Text("আবার লোড") }
        }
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
