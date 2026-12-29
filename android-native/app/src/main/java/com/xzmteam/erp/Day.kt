package com.xzmteam.erp

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.DecimalFormat
import java.util.UUID

private val bnDigits = charArrayOf('০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯')

/** "৳৫২,৫০০.৫০" as the site writes it. */
/** Money as the site writes it (App\Support\Bn::taka): lakh grouping, "৳১,৪৭,০৪০", paisa only when there are some. */
fun taka(x: Double): String {
    val a = kotlin.math.abs(x)
    val paisa = kotlin.math.round(a * 100).toLong()
    val whole = (paisa / 100).toString()
    val grouped = if (whole.length <= 3) whole else whole.dropLast(3).reversed().chunked(2).joinToString(",").reversed() + "," + whole.takeLast(3)
    val s = grouped + if (paisa % 100 != 0L) "." + (paisa % 100).toString().padStart(2, '0') else ""
    return (if (x < 0 && paisa > 0) "-" else "") + "৳" + s.map { if (it in '0'..'9') bnDigits[it - '0'] else it }.joinToString("")
}

private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

/** Which part of the day is open at the foot of the screen. */
private enum class Part { None, Reports, Cash, Deposit, Send, Staff }

/**
 * "দিনের হিসাব" of one's own hub: the day's sums, what is missing, and the work done most often (reports, cash payments,
 * the bank's deposit with its slip, giving the day in) right here. The rest opens on the site's page, at its own box.
 */
@Composable
fun DayScreen(host: MainActivity, token: String, onSite: (String) -> Unit, onHome: () -> Unit, onSignedOut: () -> Unit, onExpense: (Int?, String?) -> Unit = { _, _ -> }) {
    var hub by remember { mutableStateOf<Int?>(null) }
    var day by remember { mutableStateOf<String?>(null) }
    var d by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var part by remember { mutableStateOf(Part.None) }
    var ask by remember { mutableStateOf<Pair<String, () -> Unit>?>(null) }
    var reload by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    BackHandler { if (part != Part.None) part = Part.None else onHome() }

    var stale by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(hub, day, reload) {
        busy = true
        runCatching { Api.day(token, hub, day) }
            .onSuccess { d = it; error = null; stale = null; hub = it.getJSONObject("hub").getInt("id"); day = it.getString("day"); Offline.keep(host, "day:$hub:$day", it); Offline.keep(host, "day:last", it) }
            .onFailure {
                if ((it as? ApiError)?.status == 401) onSignedOut()
                else {
                    // No network: the accounts last seen on this phone, marked as such; nothing can be written until it is back.
                    val kept = Offline.get(host, if (hub == null) "day:last" else "day:$hub:$day")
                    if (kept != null && ((it as? ApiError)?.status ?: 0) == 0) { d = kept.first; stale = kept.second } else error = it.message
                }
            }
        busy = false
    }

    /** Sends a form; on the page's yes the day is read again. */
    fun go(method: String, path: String, fields: Map<String, String>, photo: File? = null, photoField: String = "slip", done: () -> Unit = {}) {
        val h = hub ?: return
        val dd = day ?: return
        busy = true; error = null
        scope.launch {
            runCatching { Api.send(method, "/day/$path", token, mapOf("hub" to "$h", "day" to dd) + fields, photo, photoField = photoField) }
                .onSuccess { notice = it.optString("message"); done(); reload++ }
                .onFailure { e ->
                    val err = e as? ApiError
                    if (err?.field == "this_day") {
                        // Money of an earlier day that never went to the bank: the page asks whose money this is.
                        ask = (e.message ?: "") to { go(method, path, fields + ("this_day" to "1"), photo, photoField, done) }
                    } else error = e.message
                    if (err?.status == 401) onSignedOut()
                }
            busy = false
        }
    }

    val data = d
    var pick by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
        if (data == null) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(error ?: "লোড হচ্ছে…")
                    if (error != null) Button(onClick = { reload++ }) { Text("আবার চেষ্টা করুন") }
                }
            }
            return@Box
        }
        val can = data.getJSONObject("can")
        val lines = data.getJSONArray("lines").objects()
        val sent = !data.isNull("sent_at")
        DayBoard(data, busy, stale, notice, error,
            onHome = onHome, onReload = { reload++ }, onPick = { pick = true },
            onNotice = { notice = null }, onError = { error = null },
            onStop = { s ->
                val key = s.getString("key")
                val native = when (key) {
                    "reports" -> can.optBoolean("write")
                    "cash" -> can.optBoolean("write") || can.optBoolean("ask")
                    "bank" -> can.optBoolean("write")
                    "sheet" -> can.optBoolean("send") || sent
                    "staff" -> can.optBoolean("write") && (data.optJSONArray("people")?.length() ?: 0) > 0
                    else -> false
                }
                when {
                    native && key == "reports" -> part = Part.Reports
                    native && key == "cash" -> part = Part.Cash
                    native && key == "bank" -> part = Part.Deposit
                    native && key == "sheet" -> part = Part.Send
                    native && key == "staff" -> part = Part.Staff
                    key == "costs" && can.optBoolean("expenses") -> onExpense(hub, day)
                    else -> onSite(s.getString("web"))
                }
            },
            onSheet = { onSite(data.getJSONArray("stops").objects().first { it.getString("key") == "sheet" }.getString("web")) },
            onMore = { onSite(data.getJSONArray("stops").objects().first { it.getString("key") == "sheet" }.getString("web").substringBefore('#')) },
            onHub = { hub = it; part = Part.None })
        // The piece of work of one box, in a sheet from below, as the site opens it; the board stays behind it.
        val title = data.getJSONArray("stops").objects().firstOrNull { it.getString("key") == when (part) {
            Part.Reports -> "reports"; Part.Cash -> "cash"; Part.Deposit -> "bank"; Part.Send -> "sheet"; Part.Staff -> "staff"; Part.None -> "" } }?.getString("name")
        FromBelow(open = part != Part.None, title = title ?: "", onClose = { part = Part.None }) {
                when (part) {
                    Part.Reports -> Lines("রিপোর্টের টাকা", "প্রতি লাইনে রিপোর্ট ID আর টাকা, যেমন: 776611  52,000", lines.filter { it.getString("kind") == "report" }, can.optBoolean("write"), busy,
                        onAdd = { text -> go("POST", "report", mapOf("report_text" to text)) }, onDrop = { id -> go("DELETE", "lines/$id", emptyMap()) })
                    Part.Cash -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Lines("Cash Payment", "প্রতি লাইনে SFC নম্বর আর টাকা, যেমন: SFC-34009757  500", lines.filter { it.getString("kind") == "merchant" }, true, busy,
                            onAdd = { text -> go("POST", "merchant", mapOf("merchant_text" to text)) }, onDrop = if (can.optBoolean("write")) { id -> go("DELETE", "lines/$id", emptyMap()) } else null)
                        data.getJSONArray("asks").objects().forEach { a ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("${a.getString("ref")}  ${taka(a.getDouble("amount"))} · মানার অপেক্ষায়", Modifier.weight(1f), fontSize = 14.sp)
                                if (a.optBoolean("mine")) TextButton(onClick = { go("DELETE", "asks/${a.getInt("id")}", emptyMap()) }) { Text("মুছুন") }
                            }
                        }
                        if (can.optBoolean("write") && lines.none { it.getString("kind") == "merchant" }) {
                            OutlinedButton(onClick = { go("POST", "pass", mapOf("stop" to "merchants")) { part = Part.None } }, Modifier.fillMaxWidth()) { Text("আজ ক্যাশ পেমেন্ট নেই") }
                        }
                    }
                    Part.Deposit -> Deposit(host, data, lines.filter { it.getString("kind") == "deposit" }, busy,
                        onSend = { fields, photo -> go("POST", "deposit", fields + ("request_id" to UUID.randomUUID().toString()), photo) },
                        onSlip = { id, photo -> go("POST", "lines/$id/slip", emptyMap(), photo) },
                        onGo = { way -> go("POST", "going", mapOf("way" to way, "request_id" to UUID.randomUUID().toString())) },
                        onDone = { id, fields, photo -> go("POST", "trips/$id/done", fields, photo, photoField = "files[]") },
                        onCancel = { id -> go("DELETE", "trips/$id", emptyMap()) })
                    Part.Staff -> StaffBill(host, data.getJSONArray("people").objects(), busy,
                        onSend = { fields, photo -> go("POST", "staff", fields + ("kind" to "transport") + ("request_id" to UUID.randomUUID().toString()), photo) { part = Part.None } },
                        onSite = { onSite(data.getJSONArray("stops").objects().first { it.getString("key") == "staff" }.getString("web")) })
                    Part.Send -> SendDay(data, busy, onSend = { note -> go("POST", "send", if (note.isBlank()) emptyMap() else mapOf("note" to note)) },
                        onShare = { text -> host.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "গ্রুপে পাঠান")) },
                        onPicture = { onSite(data.getJSONArray("stops").objects().first { it.getString("key") == "sheet" }.getString("web")) })
                    Part.None -> {}
                }
        }
        FromBelow(open = pick, title = "হাব ও দিন", onClose = { pick = false }) {
            DayPicker(data, onHub = { hub = it; part = Part.None; pick = false }, onDay = { day = it; part = Part.None; pick = false })
        }
    }
    ask?.let { (text, yes) ->
        AlertDialog(onDismissRequest = { ask = null }, title = { Text("কোন দিনের টাকা?") }, text = { Text(text) },
            confirmButton = { Button(onClick = { ask = null; yes() }) { Text("আজকের হিসাবেরই") } },
            dismissButton = { TextButton(onClick = { ask = null }) { Text("ওই দিনের শিটে দেব") } })
    }
}

@Composable
private fun DayPicker(d: JSONObject, onHub: (Int) -> Unit, onDay: (String) -> Unit) {
    val hubs = d.getJSONArray("hubs").objects()
    val days = d.getJSONArray("days").objects()
    val now = d.getString("day")
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (hubs.size > 1) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                hubs.take(4).forEach { h ->
                    val on = h.getInt("id") == d.getJSONObject("hub").getInt("id")
                    OutlinedButton(onClick = { onHub(h.getInt("id")) }, border = BorderStroke(if (on) 2.dp else 1.dp, if (on) MaterialTheme.colorScheme.primary else Color.LightGray)) {
                        Text(h.getString("name"), fontSize = 12.sp, maxLines = 1)
                    }
                }
            }
        } else Text(d.getJSONObject("hub").getString("name"), fontWeight = FontWeight.Bold, fontSize = 17.sp)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            days.reversed().forEach { x ->
                val date = x.getString("day")
                val on = date == now
                Column(
                    Modifier.weight(1f).clickable(enabled = date >= d.getString("first_day")) { onDay(date) }
                        .padding(vertical = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(date.substring(8).map { if (it in '0'..'9') bnDigits[it - '0'] else it }.joinToString(""), fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                        color = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onBackground, fontSize = 16.sp)
                    Text(if (x.getBoolean("sent")) "✓" else "·", color = if (x.getBoolean("sent")) Color(0xFF0F7A3D) else Color.Gray, fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun Note(text: String, good: Boolean, onClose: () -> Unit) {
    val lk = LocalLk.current
    Box13(onClick = onClose, color = if (good) lk.soft else lk.ask, line = if (good) lk.accent else lk.askLine) {
        Text(text, Modifier.padding(12.dp), color = if (good) lk.on else lk.bad)
    }
}

@Composable
private fun Sums(s: JSONObject, sent: Boolean) {
    val lk = LocalLk.current
    Box13 {
        Column(Modifier.padding(14.dp)) {
            listOf("income" to "রিপোর্টের টাকা", "merchant" to "Cash Payment", "expense" to "খরচ", "bank" to "ব্যাংকে যাবে", "deposit" to "ব্যাংকে জমা").forEach { (k, name) ->
                Row2Line(name, taka(s.optDouble(k)))
            }
            HorizontalDivider(Modifier.padding(vertical = 6.dp), color = lk.line)
            val due = s.optDouble("due")
            Row2Line(if (sent) "জমা দেওয়া হয়েছে · বাকি" else "বাকি (Due)", taka(due), strong = true, color = if (due == 0.0) lk.on else lk.bad)
        }
    }
}

private val arts = mapOf(
    "reports" to R.drawable.o_report, "cash" to R.drawable.o_cash, "costs" to R.drawable.o_bills, "staff" to R.drawable.o_mybill,
    "bank" to R.drawable.o_bank, "hub" to R.drawable.b_office, "sheet" to R.drawable.o_sheet, "panel" to R.drawable.o_upload,
)

/** One box of the day as the site's "Daily Accounts" draws it: its picture, its name, what it says, and the line under it. */
@Composable
private fun Stop(s: JSONObject, next: Boolean, onClick: () -> Unit) {
    val lk = LocalLk.current
    val done = s.optBoolean("done")
    Box13(onClick = onClick, line = if (next) lk.accent else null) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            Pic(arts[s.getString("key")] ?: R.drawable.o_sheet, 46)
            Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                Text(s.getString("name"), fontWeight = FontWeight.Bold, color = lk.ink)
                Text(s.optString("says"), fontSize = 13.sp, color = lk.muted)
                s.optString("wait").takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 13.sp, color = lk.bad) }
                Text(s.optString("line"), fontSize = 12.sp, color = if (done) lk.on else lk.muted)
            }
            Text(if (done) "✓" else "›", color = if (done) lk.accent else lk.muted, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
internal fun Lines(title: String, hint: String, lines: List<JSONObject>, write: Boolean, busy: Boolean, onAdd: (String) -> Unit, onDrop: ((Int) -> Unit)?) {
    var text by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // The sheet from below carries the name ($title); the lines start at once.
        lines.forEach { l ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(l.optString("ref"), Modifier.weight(1f))
                Text(taka(l.getDouble("amount")), fontWeight = FontWeight.Medium)
                if (onDrop != null) TextButton(onClick = { onDrop(l.getInt("id")) }, enabled = !busy) { Text("মুছুন", color = MaterialTheme.colorScheme.error) }
            }
        }
        if (write) {
            OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().height(130.dp), label = { Text(hint, fontSize = 12.sp) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text))
            Button(onClick = { onAdd(text); text = "" }, enabled = !busy && text.isNotBlank(), modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("যোগ করুন") }
        }
    }
}

@Composable
private fun Deposit(host: MainActivity, d: JSONObject, deposits: List<JSONObject>, busy: Boolean, onSend: (Map<String, String>, File?) -> Unit, onSlip: (Int, File) -> Unit,
    onGo: (String) -> Unit, onDone: (Int, Map<String, String>, File?) -> Unit, onCancel: (Int) -> Unit) {
    var amount by remember { mutableStateOf("") }
    var charge by remember { mutableStateOf("") }
    var photo by remember { mutableStateOf<File?>(null) }
    val due = d.getJSONObject("sums").optDouble("due")
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("ব্যাংক জমা", fontWeight = FontWeight.Bold, fontSize = 17.sp)
        deposits.forEach { l ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(taka(l.getDouble("amount")) + "  " + (l.optString("paid_on")), Modifier.weight(1f))
                if (l.optBoolean("slip")) Text("স্লিপ আছে ✓", color = Color(0xFF0F7A3D), fontSize = 13.sp)
                else TextButton(onClick = { host.pickPhoto { f -> if (f != null) onSlip(l.getInt("id"), f) } }, enabled = !busy) { Text("স্লিপের ছবি দিন") }
            }
        }
        if (due > 0) Text("ব্যাংকে যাওয়া বাকি: ${taka(due)}", fontSize = 14.sp)
        val trip = d.optJSONObject("trip")
        if (trip == null) {
            // "ব্যাংকে যাচ্ছি": the fare goes up by the hub's rule; mobile banking has no fare.
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { onGo("bank") }, enabled = !busy, modifier = Modifier.weight(1f)) { Text("🏦 ব্যাংকে যাচ্ছি") }
                OutlinedButton(onClick = { onGo("mobile") }, enabled = !busy, modifier = Modifier.weight(1f)) { Text("📱 মোবাইল ব্যাংকিং") }
            }
            Text("অথবা সরাসরি জমা লিখুন:", fontSize = 13.sp, color = MaterialTheme.colorScheme.onBackground.copy(alpha = .7f))
        } else {
            Text(if (trip.optString("way") == "mobile") "মোবাইল ব্যাংকিং চলছে। জমা হলে নিচে লিখুন।" else "ব্যাংকে যাওয়া লেখা আছে। জমা হলে নিচে লিখুন।", fontWeight = FontWeight.Medium)
        }
        OutlinedTextField(amount, { amount = it }, Modifier.fillMaxWidth(), label = { Text("জমার টাকা") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
        OutlinedTextField(charge, { charge = it }, Modifier.fillMaxWidth(), label = { Text("ব্যাংকের চার্জ (না থাকলে খালি)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
        OutlinedButton(onClick = { host.pickPhoto { photo = it } }, Modifier.fillMaxWidth()) { Text(if (photo == null) "স্লিপের ছবি তুলুন" else "স্লিপের ছবি নেওয়া হয়েছে ✓ (বদলাতে চাপুন)") }
        Button(
            onClick = {
                val fields = mapOf("deposit_amount" to amount, "charge" to charge, "paid_on" to d.getString("today"))
                val trip = d.optJSONObject("trip")
                if (trip != null) onDone(trip.getInt("id"), fields, photo) else onSend(fields, photo)
                amount = ""; charge = ""; photo = null
            },
            enabled = !busy && amount.isNotBlank(), modifier = Modifier.fillMaxWidth().height(48.dp),
        ) { Text(if (d.optJSONObject("trip") != null) "ব্যাংক হয়েছে" else "জমা যোগ করুন") }
        d.optJSONObject("trip")?.let { t -> TextButton(onClick = { onCancel(t.getInt("id")) }, enabled = !busy) { Text("ব্যাংকে যাওয়া বাতিল") } }
    }
}

@Composable
private fun SendDay(d: JSONObject, busy: Boolean, onSend: (String) -> Unit, onShare: (String) -> Unit, onPicture: () -> Unit) {
    var note by remember { mutableStateOf("") }
    val sent = !d.isNull("sent_at")
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("টপ শিট ও গ্রুপ", fontWeight = FontWeight.Bold, fontSize = 17.sp)
        if (sent) {
            Text("জমা দিয়েছেন ${d.optString("sent_by")}।")
            d.optString("share").takeIf { it.isNotBlank() }?.let { text ->
                Button(onClick = { onShare(text) }, Modifier.fillMaxWidth().height(48.dp)) { Text("হিসাবের লেখা গ্রুপে পাঠান") }
            }
            OutlinedButton(onClick = onPicture, Modifier.fillMaxWidth()) { Text("হিসাবের ছবি (সাইটের পাতায়)") }
        } else {
            if (d.getJSONObject("sums").optDouble("due") != 0.0) {
                OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("টাকা মেলেনি কেন (কারণ)") })
            }
            Button(onClick = { onSend(note) }, enabled = !busy, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("দিনের হিসাব জমা দিন") }
        }
    }
}

/** "স্টাফের বিল": a Transport bill of one of the hub's people, with the slip if there is one. Khoraki stays on the site's page. */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun StaffBill(host: MainActivity, people: List<JSONObject>, busy: Boolean, onSend: (Map<String, String>, File?) -> Unit, onSite: () -> Unit) {
    var who by remember { mutableStateOf<JSONObject?>(null) }
    var amount by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var photo by remember { mutableStateOf<File?>(null) }
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("স্টাফের Transport বিল", fontWeight = FontWeight.Bold, fontSize = 17.sp)
        androidx.compose.material3.ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) {
            OutlinedTextField(who?.let { it.getString("name") + " · " + it.optString("post") } ?: "", {}, readOnly = true, label = { Text("কার বিল") },
                trailingIcon = { androidx.compose.material3.ExposedDropdownMenuDefaults.TrailingIcon(open) },
                modifier = Modifier.fillMaxWidth().menuAnchor(androidx.compose.material3.MenuAnchorType.PrimaryNotEditable))
            ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                people.forEach { p -> androidx.compose.material3.DropdownMenuItem(text = { Text(p.getString("name") + " · " + p.optString("post")) }, onClick = { who = p; open = false }) }
            }
        }
        OutlinedTextField(amount, { amount = it }, Modifier.fillMaxWidth(), label = { Text("টাকা") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
        OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("কারণ (কোথা থেকে কোথায়)") }, singleLine = true)
        OutlinedButton(onClick = { host.pickPhoto { photo = it } }, Modifier.fillMaxWidth()) { Text(if (photo == null) "রসিদের ছবি (থাকলে)" else "ছবি নেওয়া হয়েছে ✓ (বদলাতে চাপুন)") }
        Button(onClick = { who?.let { onSend(mapOf("employee_id" to "${it.getInt("id")}", "bill_amount" to amount, "bill_note" to note), photo) } },
            enabled = !busy && who != null && amount.isNotBlank(), modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("বিল জমা দিন") }
        TextButton(onClick = onSite) { Text("খোরাকি আর ড্রাইভার-হেল্পারের বিল (সাইটে)") }
    }
}


private val bnMonths = listOf("জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর")

/** 2026-12-29 → ২৯ ডিসেম্বর */
private fun bnDay(d: String) = runCatching {
    val w = listOf("সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার", "রবিবার")[java.time.LocalDate.parse(d).dayOfWeek.value - 1]
    w + ", " + bn(d.substring(8).trimStart('0')) + " " + bnMonths[d.substring(5, 7).toInt() - 1]
}.getOrDefault(d)

/** The big figure of the head, as the site's DayBoard::sum: what the hub owes the bank today. */
internal fun bigSum(s: JSONObject): Pair<String, Double> {
    val income = s.optDouble("income"); val merchant = s.optDouble("merchant"); val deposit = s.optDouble("deposit"); val due = s.optDouble("due")
    return when {
        income == 0.0 && merchant == 0.0 && deposit == 0.0 -> "ব্যাংকে যাবে" to 0.0
        deposit > 0 && due <= 0 -> "ব্যাংকে জমা হয়েছে" to deposit
        deposit > 0 -> "ব্যাংকে যাওয়া বাকি" to due
        else -> "ব্যাংকে যাবে" to s.optDouble("bank")
    }
}

/**
 * "Daily Accounts" as the site draws it on a phone (day-sheet/index, hub.css): a head with the wallet, the hub and the day,
 * three figures and a bar of the eight pieces; then the eight boxes, two to a row. A box opens its work from below.
 */
@Composable
internal fun DayBoard(
    data: JSONObject, busy: Boolean, stale: Long?, notice: String?, error: String?,
    onHome: () -> Unit, onReload: () -> Unit, onPick: () -> Unit, onNotice: () -> Unit, onError: () -> Unit,
    onStop: (JSONObject) -> Unit, onSheet: () -> Unit, onHub: (Int) -> Unit = {}, onMore: () -> Unit = onSheet,
) {
    val lk = LocalLk.current
    val sums = data.getJSONObject("sums")
    val stops = data.getJSONArray("stops").objects()
    val next = data.optString("next")
    val sent = !data.isNull("sent_at")
    val missing = data.getJSONArray("missing").let { a -> (0 until a.length()).map { a.getString(it) } }
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
    SiteBar("Daily Accounts", onHome) { if (busy) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = Color.White) else BarPill("আরও", onMore) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box13 {
            Column {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Pic(R.drawable.o_wallet, 50)
                    Column(Modifier.weight(1f).padding(start = 8.dp).clickable(onClick = onPick)) {
                        // The bar already says "Daily Accounts": the card names the hub, as the home's sky names the person.
                        Text(data.getJSONObject("hub").getString("name") + " ▾", fontWeight = FontWeight.Bold, fontSize = 20.sp, color = lk.ink, lineHeight = 24.sp, maxLines = 1)
                        Text(bnDay(data.getString("day")), fontSize = 14.sp, color = lk.muted)
                    }
                    OutlinedButton(onClick = onSheet, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.5.dp, lk.deep),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp)) { Text("শিট", color = lk.deep, fontWeight = FontWeight.Bold, fontSize = 16.sp) }
                }
                HorizontalDivider(color = lk.line)
                val (says, big) = bigSum(sums)
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    Figure(says, taka(big), Modifier.weight(1.3f).background(lk.deep), big = true, color = Color.White, label = Color.White.copy(alpha = .9f), count = big)
                    Box(Modifier.fillMaxHeight().width(1.dp).background(lk.line))
                    Figure("এসেছে", taka(sums.optDouble("income")), Modifier.weight(1f))
                    Box(Modifier.fillMaxHeight().width(1.dp).background(lk.line))
                    Figure("বাদ", taka(sums.optDouble("merchant") + sums.optDouble("expense")), Modifier.weight(1f))
                }
                HorizontalDivider(color = lk.line)
                val done = stops.count { it.optBoolean("done") && it.optString("wait").isBlank() }
                Row(Modifier.padding(horizontal = 11.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    stops.forEach { s ->
                        val c = when {
                            s.optString("wait").isNotBlank() -> lk.bad
                            s.optBoolean("done") -> lk.accent
                            s.getString("key") == next -> lk.askLine
                            else -> lk.line
                        }
                        Box(Modifier.weight(1f).height(7.dp).background(c, RoundedCornerShape(4.dp)))
                    }
                    Text(bn("${stops.size}টার ${done}টা হয়েছে"), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = lk.ink, modifier = Modifier.padding(start = 4.dp))
                }
            }
        }
        data.optJSONArray("all")?.objects()?.takeIf { it.isNotEmpty() }?.let { AllHubs(it, data.getJSONObject("hub").getInt("id"), onHub) }
        stale?.let { at ->
            Box13(color = lk.ask, line = lk.askLine, onClick = onReload) {
                Text("নেট নেই: এই ফোনে শেষ দেখা হিসাব (" + bn(java.text.SimpleDateFormat("dd/MM hh:mm a", java.util.Locale.US).format(java.util.Date(at))) + ")। নেট এলে চাপ দিন।",
                    Modifier.padding(12.dp), color = lk.warn, fontSize = 14.sp)
            }
        }
        notice?.let { Box13(color = lk.soft, line = lk.accent, onClick = onNotice) { Text(it, Modifier.padding(12.dp), color = lk.on) } }
        error?.let { Box13(color = lk.ask, line = lk.askLine, onClick = onError) { Text(it, Modifier.padding(12.dp), color = lk.bad) } }
        if (missing.isNotEmpty() && !sent) {
            Box13(color = lk.ask, line = lk.askLine, onClick = { open = !open }) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 9.dp).fillMaxWidth()) {
                    Text("হিসাব জমার আগে " + bn("${missing.size}") + "টা বাকি" + if (open) "  ˄" else "  ›", color = lk.warn, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    if (open) missing.forEach { Text("• $it", color = lk.warn, fontSize = 14.sp) }
                }
            }
        }
        stops.chunked(2).forEachIndexed { r, row ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                row.forEachIndexed { i, s -> StopBox(s, s.getString("key") == next, Modifier.weight(1f).fillMaxHeight().rise(r * 2 + i)) { onStop(s) } }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        Spacer(Modifier.height(4.dp))
    }
    }
}

@Composable
private fun Figure(says: String, value: String, modifier: Modifier, big: Boolean = false, color: Color = LocalLk.current.ink, label: Color = LocalLk.current.muted, count: Double? = null) {
    Column(modifier.padding(horizontal = 11.dp, vertical = 6.dp)) {
        Text(says, fontSize = 13.sp, color = label, maxLines = 1)
        if (count != null) CountTaka(count) { Text(it, fontSize = if (big) 22.sp else 16.sp, fontWeight = FontWeight.Bold, color = color, maxLines = 1) }
        else Text(value, fontSize = if (big) 22.sp else 16.sp, fontWeight = FontWeight.Bold, color = color, maxLines = 1)
    }
}

/** The site's tones of the eight boxes (hub.css .to-*): light ground, ink; night ground, night ink. */
private val tones = mapOf(
    "green" to listOf(0xFFD6F2E0, 0xFF0B7D4C, 0xFF1C4A35, 0xFF5FD39A), "violet" to listOf(0xFFE8E1FD, 0xFF6B40D8, 0xFF3A2F66, 0xFFB9A2FF),
    "orange" to listOf(0xFFFFE6D1, 0xFFC44A0B, 0xFF4F3020, 0xFFFFB27A), "pink" to listOf(0xFFFDDEEB, 0xFFC5296F, 0xFF4C2236, 0xFFFF9CC6),
    "blue" to listOf(0xFFDBE9FE, 0xFF1A66D6, 0xFF1D3A63, 0xFF8BB8FF), "teal" to listOf(0xFFD2F1EF, 0xFF0B7A75, 0xFF173F3D, 0xFF6ADBD3),
    "yellow" to listOf(0xFFFFF0BF, 0xFF8F5F00, 0xFF4A3B12, 0xFFFFD36A),
)

/** Which tone each box has on the site (App\Support\DayBoard), for a site that does not send it. */
private val toneOf = mapOf("reports" to "green", "cash" to "violet", "costs" to "orange", "staff" to "pink", "bank" to "blue", "hub" to "teal", "sheet" to "green", "panel" to "yellow")

/**
 * One of the eight boxes as the site draws it (hub.css .hd-stop): the name and what it says at the top, the picture on a round of
 * its tone at the bottom right, the button in its tone at the bottom left, and under a line how far it is. The one to do now has the gold ring.
 */
@Composable
private fun StopBox(s: JSONObject, now: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val lk = LocalLk.current
    val night = lk === DarkLk
    val done = s.optBoolean("done")
    val wait = s.optString("wait")
    val tone = tones[s.optString("tone").ifBlank { toneOf[s.getString("key")] ?: "green" }] ?: tones.getValue("green")
    val ground = Color(if (night) tone[2] else tone[0])
    val ink = Color(if (night) tone[3] else tone[1])
    val shape = RoundedCornerShape(13.dp)
    val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    Box(modifier.press(src).height(152.dp)
        .then(if (now) Modifier.border(3.dp, Color(0xFFFFC93C), shape) else if (wait.isNotBlank()) Modifier.border(2.dp, lk.bad, shape) else Modifier.border(1.dp, lk.line, shape))
        .background(lk.card, shape).clip(shape).clickable(interactionSource = src, indication = androidx.compose.material3.ripple(), onClick = onClick)) {
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                Box(Modifier.align(Alignment.BottomEnd).offset(x = 22.dp, y = 30.dp).size(112.dp).background(ground, RoundedCornerShape(56.dp)))
                androidx.compose.foundation.Image(painterResource(arts[s.getString("key")] ?: R.drawable.o_sheet), null,
                    Modifier.align(Alignment.BottomEnd).padding(end = 9.dp, bottom = 7.dp).size(62.dp))
                // The words stay above the button: one line each, so a long line never runs under it.
                Column(Modifier.padding(start = 12.dp, end = 8.dp, top = 9.dp, bottom = 46.dp)) {
                    Text(s.getString("name"), fontWeight = FontWeight.Bold, color = lk.ink, fontSize = 17.sp, maxLines = 1, lineHeight = 20.sp)
                    Text(s.optString("says"), fontSize = 13.5.sp, color = lk.muted, maxLines = 1, lineHeight = 17.sp, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    if (wait.isNotBlank()) Text(wait, fontSize = 13.sp, color = lk.bad, maxLines = 1, lineHeight = 16.sp, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                }
                val label = when { done && wait.isBlank() -> "✓"; now -> s.optString("do").ifBlank { "খুলুন" }; else -> "খুলুন" }
                Box(Modifier.align(Alignment.BottomStart).padding(start = 12.dp, bottom = 10.dp).height(32.dp)
                    .background(if (done && wait.isBlank()) (if (night) Color(0xFF1B4733) else Color(0xFFD6F2E0)) else if (now) Color(0xFFFFC93C) else ground, RoundedCornerShape(16.dp))
                    .padding(horizontal = 11.dp), contentAlignment = Alignment.Center) {
                    Text(label, fontSize = 14.5.sp, fontWeight = FontWeight.Bold,
                        color = if (done && wait.isBlank()) (if (night) Color(0xFF7FE0B0) else Color(0xFF0B6B41)) else if (now) Color(0xFF3D2A00) else ink)
                }
            }
            HorizontalDivider(color = lk.line)
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f).height(6.dp).background(if (done) lk.accent else lk.line, RoundedCornerShape(3.dp)))
                Text(s.optString("line"), fontSize = 13.sp, color = if (done) lk.on else lk.muted, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
            }
        }
    }
}

/** A sheet from below over a dimmed page, rounded on top, as the site's work boxes (hub.css .hd-box); a tap outside closes it. */
@Composable
internal fun FromBelow(open: Boolean, title: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    val lk = LocalLk.current
    androidx.compose.animation.AnimatedVisibility(open, enter = androidx.compose.animation.fadeIn(), exit = androidx.compose.animation.fadeOut()) {
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .42f)).clickable(interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, indication = null, onClick = onClose))
    }
    androidx.compose.animation.AnimatedVisibility(open, Modifier.fillMaxSize(),
        enter = androidx.compose.animation.slideInVertically { it }, exit = androidx.compose.animation.slideOutVertically { it }) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            Column(Modifier.fillMaxWidth().heightIn(max = 640.dp).background(lk.bg, RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp))
                .clickable(interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, indication = null) {}
                .imePadding().padding(horizontal = 16.dp)) {
                Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 9.dp).width(40.dp).height(5.dp).background(lk.line, RoundedCornerShape(3.dp)))
                Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = lk.ink)
                    TextButton(onClick = onClose) { Text("✕", fontSize = 20.sp, color = lk.muted) }
                }
                Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 18.dp)) { content() }
            }
        }
    }
}

/** The owner's or a zone's day at a glance: how many hubs gave the day in, and each hub with what is still in it; a tap opens that hub. */
@Composable
private fun AllHubs(all: List<JSONObject>, now: Int, onHub: (Int) -> Unit) {
    val lk = LocalLk.current
    var more by remember { mutableStateOf(false) }
    val sent = all.count { it.optBoolean("sent") }
    Box13 {
        Column(Modifier.padding(vertical = 8.dp)) {
            Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Pic(R.drawable.b_hub, 34)
                Text("আজ সব হাব", Modifier.weight(1f).padding(start = 8.dp), fontWeight = FontWeight.Bold, color = lk.ink, fontSize = 16.sp)
                Text(bn("$sent/${all.size}") + " জমা", fontWeight = FontWeight.Bold, color = if (sent == all.size) lk.on else lk.warn, fontSize = 14.sp)
            }
            (if (more) all else all.take(5)).forEach { h ->
                HorizontalDivider(Modifier.padding(top = 7.dp), color = lk.line)
                Row(Modifier.fillMaxWidth().clickable { onHub(h.getInt("id")) }.padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(h.getString("name"), fontWeight = if (h.getInt("id") == now) FontWeight.Bold else FontWeight.Medium, color = lk.ink, fontSize = 14.5.sp, maxLines = 1)
                        val due = h.optDouble("due")
                        if (due > 0) Text(taka(due) + " ব্যাংকে যায়নি" + if (h.optInt("days") > 1) " (" + bn("${h.optInt("days")}") + " দিনের)" else "", fontSize = 12.5.sp, color = lk.bad)
                    }
                    Text(if (h.optBoolean("sent")) "জমা ✓" else "জমা হয়নি", fontSize = 13.sp, fontWeight = FontWeight.Bold,
                        color = if (h.optBoolean("sent")) lk.on else lk.warn,
                        modifier = Modifier.background(if (h.optBoolean("sent")) lk.soft else lk.ask, RoundedCornerShape(10.dp)).padding(horizontal = 9.dp, vertical = 3.dp))
                }
            }
            if (all.size > 5) TextButton(onClick = { more = !more }, Modifier.padding(start = 4.dp)) { Text(if (more) "কম দেখুন" else "সব ${bn("${all.size}")}টা হাব দেখুন", color = lk.on) }
        }
    }
}

