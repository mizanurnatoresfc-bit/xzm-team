package com.xzmteam.erp

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/** "লোকেশন হাজিরা" in the app: one button, the phone's location, and where the site says it was (at the hub, on the route, how far). */
@Composable
fun HereScreen(host: MainActivity, token: String, owner: Boolean, onSite: (String) -> Unit, onHome: () -> Unit, onSignedOut: () -> Unit) {
    val lk = LocalLk.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    fun give() {
        if (busy) return
        error = null
        host.askLocation { ok ->
            if (!ok) { error = "লোকেশনের অনুমতি দেওয়া হয়নি। ফোনের Settings থেকে XZM TEAM-এর Location চালু করুন।"; return@askLocation }
            busy = true
            scope.launch {
                val l = Track.now(host)
                if (l == null) { busy = false; error = "লোকেশন পাওয়া যায়নি। ফোনের Location চালু করে আবার চাপুন।"; return@launch }
                runCatching {
                    Api.send("POST", "/here", token, mapOf("kind" to "attendance", "lat" to "%.7f".format(java.util.Locale.US, l.latitude),
                        "lng" to "%.7f".format(java.util.Locale.US, l.longitude), "accuracy" to l.accuracy.toInt().toString()))
                }.onSuccess { r ->
                    val d = r.optJSONObject("data") ?: r
                    said = d.optString("says") to d.optBoolean("good")
                    host.site.forget()
                }.onFailure { if ((it as? ApiError)?.status == 401) onSignedOut() else error = it.message ?: "হাজিরা দেওয়া যায়নি।" }
                busy = false
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onHome) { Text("‹ হোম", fontWeight = FontWeight.Bold) }
            Text("লোকেশন হাজিরা", Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = 18.sp)
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Box13 {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("হাবে থাকুন বা রুটে, যেখানে আছেন সেখান থেকেই দিন।", color = lk.ink, fontSize = 16.sp)
                    Text("ফোনের লোকেশন শুধু এই হাজিরার সাথে একবার নেওয়া হয়, আর শুধু মালিক (অ্যাডমিন) দেখেন।", color = lk.muted, fontSize = 13.sp)
                }
            }
            MainButton(if (busy) "লোকেশন নেওয়া হচ্ছে…" else "📍 লোকেশনসহ হাজিরা দিন", Modifier.fillMaxWidth(), enabled = !busy) { give() }
            said?.let { (s, good) ->
                Box13(color = if (good) lk.soft else lk.ask, line = if (good) lk.accent else lk.askLine) {
                    Text("হাজিরা দেওয়া হয়েছে: $s", Modifier.padding(16.dp), color = if (good) lk.deep else lk.warn, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }
            }
            error?.let { Box13(color = lk.ask, line = lk.askLine) { Text(it, Modifier.padding(16.dp), color = lk.warn) } }
            if (owner) TextButton(onClick = { onSite("/here") }) { Text("আজকের সবার হাজিরা আর রাইডাররা কোথায় (সাইটে)") }
        }
    }
}
