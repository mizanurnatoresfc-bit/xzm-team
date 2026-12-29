package com.xzmteam.erp

import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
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
        SiteBar("লোকেশন হাজিরা", onHome)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // The clock card: the time now, large, and the day, as the home's cards are set (14 apart, 12 between).
            var now by remember { mutableStateOf(java.time.LocalTime.now()) }
            androidx.compose.runtime.LaunchedEffect(Unit) { while (true) { now = java.time.LocalTime.now(); kotlinx.coroutines.delay(1000L * (60 - now.second).coerceAtLeast(1)) } }
            Box13(Modifier.rise(0)) {
                Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Pic(R.drawable.o_gate, 64)
                    Column(Modifier.weight(1f).padding(start = 14.dp)) {
                        Text(bn(now.format(java.time.format.DateTimeFormatter.ofPattern("h:mm"))) + if (now.hour < 12) " সকাল" else if (now.hour < 17) " দুপুর" else " সন্ধ্যা",
                            fontSize = 28.sp, fontWeight = FontWeight.Bold, color = lk.ink, lineHeight = 32.sp)
                        Text(java.time.LocalDate.now().let { d -> listOf("সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার", "রবিবার")[d.dayOfWeek.value - 1] + ", " + bn("${d.dayOfMonth}") + " " +
                            listOf("জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর")[d.monthValue - 1] },
                            fontSize = 14.sp, color = lk.muted)
                    }
                }
            }
            // The one thing this screen is for: a large round button, a soft ring breathing round it while it waits.
            val motion = LocalMotion.current && said == null && !busy
            val ring = if (motion) androidx.compose.animation.core.rememberInfiniteTransition(label = "ring").animateFloat(0f, 1f,
                androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(1800), androidx.compose.animation.core.RepeatMode.Restart), label = "ring").value else 0f
            Box(Modifier.fillMaxWidth().padding(vertical = 10.dp).rise(1), contentAlignment = Alignment.Center) {
                Box(Modifier.size(190.dp).graphicsLayer { scaleX = 1f + ring * .12f; scaleY = 1f + ring * .12f; alpha = (1f - ring) * .5f }.background(lk.accent.copy(alpha = .35f), androidx.compose.foundation.shape.CircleShape))
                val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
                Column(Modifier.size(170.dp).press(src).background(if (said?.second == true) lk.accent else lk.deep, androidx.compose.foundation.shape.CircleShape)
                    .clickable(interactionSource = src, indication = androidx.compose.material3.ripple(bounded = false), enabled = !busy) { give() },
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Image(painterResource(R.drawable.n_o_clock), null, Modifier.size(56.dp))
                    Text(when { busy -> "লোকেশন নিচ্ছি…"; said?.second == true -> "দেওয়া হয়েছে"; else -> "হাজিরা দিন" },
                        color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp))
                }
            }
            said?.let { (s, good) ->
                Box13(color = if (good) lk.soft else lk.ask, line = if (good) lk.accent else lk.askLine) {
                    Text(s, Modifier.padding(16.dp), color = if (good) lk.deep else lk.warn, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }
            }
            error?.let { Box13(color = lk.ask, line = lk.askLine) { Text(it, Modifier.padding(16.dp), color = lk.warn) } }
            Text("হাবে থাকুন বা রুটে, যেখানে আছেন সেখান থেকেই দিন। লোকেশন শুধু এই হাজিরার সাথে একবার নেওয়া হয়, আর শুধু মালিক দেখেন।",
                Modifier.padding(horizontal = 6.dp), color = lk.muted, fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center, lineHeight = 18.sp)
            if (owner) TextButton(onClick = { onSite("/here") }) { Text("আজকের সবার হাজিরা আর রাইডাররা কোথায় (সাইটে)") }
        }
    }
}
