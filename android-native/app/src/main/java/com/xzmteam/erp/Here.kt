package com.xzmteam.erp

import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxHeight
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
    // The person's own day from the site: until when the sheet takes their word, day off, what they gave. Null until read,
    // or on a site that does not answer it yet: then the screen is as before, the button always open.
    var today by remember { mutableStateOf(hereSample) }
    var reads by remember { mutableStateOf(0) }
    androidx.compose.runtime.LaunchedEffect(reads) {
        if (hereSample == null) today = runCatching { Api.get(token, "/attendance/today").let { it.optJSONObject("data") ?: it } }.getOrNull() ?: today
    }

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
                    reads++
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
            val off = today?.optBoolean("off") == true
            val closed = today?.optBoolean("closed") == true
            val marks = today?.optJSONArray("marks")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.orEmpty()
            val until = today?.optString("closes_says")?.takeIf { it.isNotBlank() }
            val open = !off && !closed
            val motion = LocalMotion.current && said == null && !busy && open
            val ring = if (motion) androidx.compose.animation.core.rememberInfiniteTransition(label = "ring").animateFloat(0f, 1f,
                androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(1800), androidx.compose.animation.core.RepeatMode.Restart), label = "ring").value else 0f
            Box(Modifier.fillMaxWidth().padding(vertical = 10.dp).rise(1), contentAlignment = Alignment.Center) {
                Box(Modifier.size(190.dp).graphicsLayer { scaleX = 1f + ring * .12f; scaleY = 1f + ring * .12f; alpha = (1f - ring) * .5f }.background(lk.accent.copy(alpha = .35f), androidx.compose.foundation.shape.CircleShape))
                val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
                Column(Modifier.size(170.dp).press(src).background(when { !open -> lk.line; said?.second == true || marks.isNotEmpty() -> lk.accent; else -> lk.deep }, androidx.compose.foundation.shape.CircleShape)
                    .clickable(interactionSource = src, indication = androidx.compose.material3.ripple(bounded = false), enabled = !busy && open) { give() },
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Image(painterResource(R.drawable.n_o_clock), null, Modifier.size(56.dp))
                    Text(when { off -> "আজ ছুটি"; closed -> "সময় শেষ"; busy -> "লোকেশন নিচ্ছি…"; said != null || marks.isNotEmpty() -> "দেওয়া হয়েছে"; else -> "হাজিরা দিন" },
                        color = if (open) Color.White else lk.muted, fontSize = 18.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp))
                }
            }
            Text(when {
                    off -> "আজ আপনার সাপ্তাহিক ছুটি। হাজিরা দিতে হবে না।"
                    closed -> "আজকের হাজিরার সময় ${until?.let { "$it-এ " } ?: ""}শেষ হয়েছে। দিতে না পারলে ম্যানেজারকে বলুন।"
                    until != null -> "আজকের হাজিরা খোলা $until পর্যন্ত।"
                    else -> ""
                }, Modifier.fillMaxWidth(), color = if (closed) lk.warn else lk.ink, fontSize = 15.sp, fontWeight = FontWeight.Medium,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            if (marks.isNotEmpty()) Box13 {
                Column(Modifier.padding(vertical = 6.dp)) {
                    Text("আজ দিয়েছেন", Modifier.padding(horizontal = 14.dp, vertical = 6.dp), fontWeight = FontWeight.Bold, fontSize = 16.sp, color = lk.ink)
                    marks.forEach { m ->
                        androidx.compose.material3.HorizontalDivider(color = lk.line)
                        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp)) {
                            Text(m.optString("at"), Modifier.width(70.dp), color = lk.muted, fontSize = 15.sp)
                            Text(m.optString("says"), Modifier.weight(1f), color = if (m.optBoolean("good")) lk.on else lk.warn, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
            // The day's sheet takes the person's own word (online attendance given or not); the manager then decides.
            today?.let { t ->
                val word = t.optString("said").takeIf { !t.isNull("said") && it.isNotBlank() }
                val verdict = t.optString("verdict").takeIf { !t.isNull("verdict") && it.isNotBlank() }
                if (!off) Box13(onClick = if (word == null && open) ({ onSite(t.optString("sheet", "/app/khata-attendance")) }) else null) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("হাজিরা খাতায় আপনার কথা", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = lk.ink)
                        Text(word ?: if (open) "এখনো জানাননি। চাপ দিয়ে খাতায় জানান।" else "জানানো হয়নি।", color = if (word != null) lk.ink else lk.warn, fontSize = 14.sp)
                        verdict?.let { Text("ম্যানেজার: $it", color = lk.on, fontSize = 14.sp, fontWeight = FontWeight.Medium) }
                    }
                }
                t.optJSONObject("month")?.let { m ->
                    Text("এ মাসে, ম্যানেজার দেখার পরে", Modifier.padding(start = 4.dp, top = 4.dp), color = lk.muted, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    Row(Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        val w = Modifier.weight(1f).fillMaxHeight()
                        LiveFigure(bn("${m.optInt("present")}"), "দিন অনলাইন হাজিরা", w, lk.on)
                        LiveFigure(bn("${m.optInt("late") + m.optInt("missing")}"), "দিন দেরি বা অনলাইন বাকি", w, lk.warn)
                        LiveFigure(bn("${m.optInt("leave") + m.optInt("absent")}"), "দিন ছুটি বা অনুপস্থিত", w, lk.muted)
                    }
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

/** For pictures drawn without a phone: the day the attendance screen shows in place of the site's answer. */
internal var hereSample: org.json.JSONObject? = null

