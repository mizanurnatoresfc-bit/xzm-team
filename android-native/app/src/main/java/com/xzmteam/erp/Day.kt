package com.xzmteam.erp

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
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
fun taka(x: Double): String {
    val s = DecimalFormat("#,##0.##").format(kotlin.math.abs(x))
    return (if (x < 0) "-" else "") + "৳" + s.map { if (it in '0'..'9') bnDigits[it - '0'] else it }.joinToString("")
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
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onHome) { Text("‹ হোম", fontWeight = FontWeight.Bold) }
            Text("দিনের হিসাব", Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = 18.sp)
            if (busy) CircularProgressIndicator(Modifier.width(20.dp).height(20.dp), strokeWidth = 2.dp) else TextButton(onClick = { reload++ }) { Text("নতুন করে") }
        }
        if (data == null) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(error ?: "লোড হচ্ছে…")
                    if (error != null) Button(onClick = { reload++ }) { Text("আবার চেষ্টা করুন") }
                }
            }
            return@Column
        }
        val can = data.getJSONObject("can")
        val sums = data.getJSONObject("sums")
        val lines = data.getJSONArray("lines").objects()
        val sent = !data.isNull("sent_at")
        LazyColumn(Modifier.weight(1f).imePadding(), contentPadding = androidx.compose.foundation.layout.PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                DayPicker(data, onHub = { hub = it; part = Part.None }, onDay = { day = it; part = Part.None })
            }
            notice?.let { n -> item { Note(n, good = true) { notice = null } } }
            error?.let { e -> item { Note(e, good = false) { error = null } } }
            item { Sums(sums, sent) }
            val missing = data.getJSONArray("missing")
            stale?.let { at -> item {
                Box13(color = LocalLk.current.ask, line = LocalLk.current.askLine, onClick = { reload++ }) {
                    Text("নেট নেই: এটা এই ফোনে শেষ দেখা হিসাব (" + bn(java.text.SimpleDateFormat("dd/MM hh:mm a", java.util.Locale.US).format(java.util.Date(at))) + ")। নেট এলে চাপ দিন।",
                        Modifier.padding(12.dp), color = LocalLk.current.warn, fontSize = 14.sp)
                }
            } }
            if (missing.length() > 0 && !sent) item {
                Box13(color = LocalLk.current.ask, line = LocalLk.current.askLine) {
                    Column(Modifier.padding(12.dp).fillMaxWidth()) {
                        (0 until missing.length()).forEach { Text("• " + missing.getString(it), color = LocalLk.current.warn, fontSize = 14.sp) }
                    }
                }
            }
            items(data.getJSONArray("stops").objects()) { s ->
                val key = s.getString("key")
                val native = when (key) {
                    "reports" -> can.optBoolean("write")
                    "cash" -> can.optBoolean("write") || can.optBoolean("ask")
                    "bank" -> can.optBoolean("write")
                    "sheet" -> can.optBoolean("send") || sent
                    "staff" -> can.optBoolean("write") && (data.optJSONArray("people")?.length() ?: 0) > 0
                    else -> false
                }
                Stop(s, next = data.optString("next") == key) {
                    when {
                        native && key == "reports" -> part = Part.Reports
                        native && key == "cash" -> part = Part.Cash
                        native && key == "bank" -> part = Part.Deposit
                        native && key == "sheet" -> part = Part.Send
                        native && key == "staff" -> part = Part.Staff
                        key == "costs" && can.optBoolean("expenses") -> onExpense(hub, day)
                        else -> onSite(s.getString("web"))
                    }
                }
            }
            item {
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
                    Part.None -> Text("কোনো ঘরে চাপ দিলে সেটা এখানে খুলবে। খরচ অ্যাপের নিজের পাতায়, স্টাফের বিল আর হাবের খরচ সাইটের পাতায় খোলে।", fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.onBackground.copy(alpha = .6f))
                }
            }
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
        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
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
private fun Lines(title: String, hint: String, lines: List<JSONObject>, write: Boolean, busy: Boolean, onAdd: (String) -> Unit, onDrop: ((Int) -> Unit)?) {
    var text by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, fontWeight = FontWeight.Bold, fontSize = 17.sp)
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

