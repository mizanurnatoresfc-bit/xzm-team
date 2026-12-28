package com.xzmteam.erp

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate

private fun JSONArray.list() = (0 until length()).map { getJSONObject(it) }
private fun JSONObject.pairs(): List<Pair<String, String>> = keys().asSequence().map { it to optString(it) }.toList()
private fun JSONObject.name(key: String) = optJSONObject(key)?.optString("name").orEmpty()

private enum class Tab(val label: String) { Staff("কর্মী"), Exits("চাকরি ছাড়া"), Demands("লোক চাই") }

/** The hub's people, leaving and demands for people: the API v1 the site already has, by the site's own rules and scope. */
@Composable
fun PeopleScreen(host: MainActivity, token: String, perms: Set<String>, start: String, onSite: (String) -> Unit, onHome: () -> Unit, onSignedOut: () -> Unit) {
    val tabs = buildList {
        if ("employees.view" in perms) add(Tab.Staff)
        if ("exits.request" in perms || "exits.approve" in perms) add(Tab.Exits)
        if (perms.any { it in setOf("demands.request", "demands.manage", "candidates.create") }) add(Tab.Demands)
    }
    var tab by remember { mutableStateOf(tabs.firstOrNull { it.name.lowercase() == start } ?: tabs.firstOrNull() ?: Tab.Staff) }
    var lists by remember { mutableStateOf<JSONObject?>(null) }
    var message by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    LaunchedEffect(Unit) { lists = runCatching { Api.get(token, "/lists") }.getOrNull() }
    BackHandler(onBack = onHome)
    val fail: (Throwable) -> Unit = { e -> if ((e as? ApiError)?.status == 401) onSignedOut() else message = (e.message ?: "") to false }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onHome) { Text("‹ হোম", fontWeight = FontWeight.Bold) }
            tabs.forEach { t ->
                TextButton(onClick = { tab = t; message = null }) {
                    Text(t.label, fontWeight = if (t == tab) FontWeight.Bold else FontWeight.Normal, color = if (t == tab) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onBackground)
                }
            }
        }
        message?.let { (m, good) ->
            Card(Modifier.fillMaxWidth().padding(horizontal = 12.dp).clickable { message = null }, colors = CardDefaults.cardColors(containerColor = if (good) Color(0xFFE3F4EA) else Color(0xFFFDE7E7))) {
                Text(m, Modifier.padding(12.dp), color = if (good) Color(0xFF0B5A2C) else Color(0xFF8A1C1C))
            }
        }
        val ok: (String) -> Unit = { message = it to true }
        when (tab) {
            Tab.Staff -> Staff(host, token, perms, lists, onSite, ok, fail)
            Tab.Exits -> Exits(token, ok, fail)
            Tab.Demands -> Demands(token, perms, lists, ok, fail)
        }
    }
}

@Composable
private fun Choice(label: String, options: List<Pair<String, String>>, value: String?, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { open = true }, Modifier.fillMaxWidth()) {
            Text(options.firstOrNull { it.first == value }?.second ?: label, Modifier.weight(1f), maxLines = 1)
            Text("▾")
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (k, v) -> DropdownMenuItem(text = { Text(v) }, onClick = { onPick(k); open = false }) }
        }
    }
}

@Composable
private fun Row2(a: String, b: String) {
    Row { Text(a, Modifier.width(110.dp), color = MaterialTheme.colorScheme.onSurface.copy(alpha = .6f), fontSize = 14.sp); Text(b, fontSize = 14.sp) }
}

/** Asks for the reason when one is needed (a refusal), then does it. */
@Composable
private fun Reason(title: String, needed: Boolean, onDone: (String) -> Unit, onCancel: () -> Unit) {
    var note by remember { mutableStateOf("") }
    AlertDialog(onDismissRequest = onCancel, title = { Text(title) },
        text = { OutlinedTextField(note, { note = it }, label = { Text(if (needed) "কারণ (লিখতেই হবে)" else "মন্তব্য (চাইলে)") }) },
        confirmButton = { Button(onClick = { onDone(note) }, enabled = !needed || note.isNotBlank()) { Text("ঠিক আছে") } },
        dismissButton = { TextButton(onClick = onCancel) { Text("বাদ দিন") } })
}

@Composable
private fun Staff(host: MainActivity, token: String, perms: Set<String>, lists: JSONObject?, onSite: (String) -> Unit, ok: (String) -> Unit, fail: (Throwable) -> Unit) {
    var q by remember { mutableStateOf("") }
    val people = remember { mutableStateListOf<JSONObject>() }
    var page by remember { mutableStateOf(1) }
    var last by remember { mutableStateOf(1) }
    var total by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var seen by remember { mutableStateOf<JSONObject?>(null) }
    var leaving by remember { mutableStateOf<JSONObject?>(null) }
    var search by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    fun load(p: Int) {
        busy = true
        scope.launch {
            runCatching { Api.get(token, "/employees?per_page=30&page=$p&q=" + URLEncoder.encode(q.trim(), "UTF-8")) }
                .onSuccess { r ->
                    if (p == 1) people.clear()
                    people += r.getJSONArray("data").list()
                    r.optJSONObject("meta")?.let { page = it.optInt("current_page", p); last = it.optInt("last_page", p); total = it.optInt("total") }
                }.onFailure(fail)
            busy = false
        }
    }
    LaunchedEffect(search) { load(1) }
    leaving?.let { e -> ExitForm(token, e, lists, onDone = { leaving = null; seen = null; ok(it); search++ }, onCancel = { leaving = null }, fail = fail); return }
    seen?.let { e ->
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            BackHandler { seen = null }
            TextButton(onClick = { seen = null }) { Text("‹ তালিকা") }
            Text(e.optString("name"), fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Row2("পদবি", e.optString("designation_label"))
            Row2("হাব", e.name("hub"))
            Row2("অবস্থা", e.optString("status_label"))
            Row2("কোড", e.optString("employee_code"))
            e.optString("company_id").takeIf { it.isNotBlank() && it != "null" }?.let { Row2("কোম্পানি আইডি", it) }
            e.optString("joining_date").takeIf { it.isNotBlank() && it != "null" }?.let { Row2("যোগদান", it) }
            e.optString("blood_group").takeIf { it.isNotBlank() && it != "null" }?.let { Row2("রক্তের গ্রুপ", it) }
            val phone = e.optString("phone").takeIf { it.isNotBlank() && it != "null" }
            phone?.let { p ->
                Row2("মোবাইল", p)
                Button(onClick = { host.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$p"))) }, Modifier.fillMaxWidth()) { Text("কল করুন") }
            }
            if ("exits.request" in perms && e.optString("status") in setOf("active", "on_leave", "pending")) {
                OutlinedButton(onClick = { leaving = e }, Modifier.fillMaxWidth()) { Text("চাকরি ছাড়ার খবর দিন") }
            }
            OutlinedButton(onClick = { onSite("/employees/${e.optInt("id")}") }, Modifier.fillMaxWidth()) { Text(if (e.optJSONObject("can")?.optBoolean("update") == true) "সাইটে খুলুন ও বদলান" else "সাইটে খুলুন") }
        }
        return
    }
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth().padding(12.dp), singleLine = true, label = { Text("নাম, মোবাইল বা আইডি দিয়ে খুঁজুন") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { search++ }),
            trailingIcon = { TextButton(onClick = { search++ }) { Text("খুঁজুন") } })
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { Text(if (busy && people.isEmpty()) "লোড হচ্ছে…" else "মোট $total জন", fontSize = 13.sp, color = MaterialTheme.colorScheme.onBackground.copy(alpha = .6f)) }
            items(people, key = { it.optInt("id") }) { e ->
                Card(Modifier.fillMaxWidth().clickable { seen = e }, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                    Column(Modifier.padding(12.dp)) {
                        Text(e.optString("name"), fontWeight = FontWeight.Bold)
                        Text(listOf(e.optString("designation_label"), e.name("hub"), e.optString("status_label")).filter { it.isNotBlank() }.joinToString(" · "), fontSize = 13.sp,
                            color = MaterialTheme.colorScheme.onSurface.copy(alpha = .7f))
                    }
                }
            }
            if (page < last) item {
                OutlinedButton(onClick = { load(page + 1) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(if (busy) "লোড হচ্ছে…" else "আরও দেখুন") }
            }
        }
    }
}

@Composable
private fun ExitForm(token: String, e: JSONObject, lists: JSONObject?, onDone: (String) -> Unit, onCancel: () -> Unit, fail: (Throwable) -> Unit) {
    var lastDay by remember { mutableStateOf(LocalDate.now().toString()) }
    var reason by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    val clearance = remember { mutableStateListOf<String>() }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onCancel)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("চাকরি ছাড়া: ${e.optString("name")}", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        OutlinedTextField(lastDay, { lastDay = it }, Modifier.fillMaxWidth(), label = { Text("শেষ কাজের দিন (বছর-মাস-দিন)") }, singleLine = true)
        Choice("কারণ বাছুন", lists?.optJSONObject("exit_reasons")?.pairs().orEmpty(), reason) { reason = it }
        OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("বিস্তারিত (\"অন্য\" কারণে লাগবেই)") })
        Text("যা ফেরত বা জমা হয়েছে", fontWeight = FontWeight.Bold)
        lists?.optJSONObject("exit_clearance")?.pairs().orEmpty().forEach { (k, v) ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { if (k in clearance) clearance -= k else clearance += k }) {
                Checkbox(k in clearance, { if (it) clearance += k else clearance -= k }); Text(v)
            }
        }
        Button(onClick = {
            busy = true
            scope.launch {
                runCatching {
                    Api.post(token, "/employees/${e.optInt("id")}/exit", JSONObject().put("last_day", lastDay).put("reason_type", reason).put("note", note).put("clearance", JSONArray(clearance.toList())))
                }.onSuccess { onDone("চাকরি ছাড়ার খবর পাঠানো হয়েছে।") }.onFailure(fail)
                busy = false
            }
        }, enabled = !busy && reason != null, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("পাঠান") }
        TextButton(onClick = onCancel, Modifier.fillMaxWidth()) { Text("বাদ দিন") }
    }
}

@Composable
private fun StatusChips(options: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        options.forEach { (k, v) ->
            OutlinedButton(onClick = { onPick(k) }, border = BorderStroke(if (k == value) 2.dp else 1.dp, if (k == value) MaterialTheme.colorScheme.primary else Color.LightGray),
                contentPadding = PaddingValues(horizontal = 10.dp)) { Text(v, fontSize = 12.sp) }
        }
    }
}

/** Lists of the API that answer {data: [...]}, with buttons that post and read again. */
@Composable
private fun Records(token: String, path: String, reload: Int, fail: (Throwable) -> Unit, row: @Composable (JSONObject) -> Unit) {
    var items by remember { mutableStateOf<List<JSONObject>?>(null) }
    LaunchedEffect(path, reload) {
        runCatching { Api.get(token, path) }.onSuccess { items = it.getJSONArray("data").list() }.onFailure { items = items ?: emptyList(); fail(it) }
    }
    val list = items
    if (list == null) {
        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        return
    }
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (list.isEmpty()) item { Text("এখানে কিছু নেই।", color = MaterialTheme.colorScheme.onBackground.copy(alpha = .6f)) }
        items(list, key = { it.optInt("id") }) { row(it) }
    }
}

@Composable
private fun Exits(token: String, ok: (String) -> Unit, fail: (Throwable) -> Unit) {
    var status by remember { mutableStateOf("pending") }
    var reload by remember { mutableStateOf(0) }
    var deciding by remember { mutableStateOf<Pair<JSONObject, Boolean>?>(null) }
    val scope = rememberCoroutineScope()
    fun act(id: Int, what: String, note: String?) = scope.launch {
        runCatching { Api.post(token, "/exits/$id/$what", JSONObject().apply { if (!note.isNullOrBlank()) put("decision_note", note) }) }
            .onSuccess { ok(when (what) { "approve" -> "মানা হয়েছে।"; "reject" -> "মানা হয়নি, যিনি পাঠিয়েছেন তিনি জানবেন।"; else -> "ফিরিয়ে নেওয়া হয়েছে।" }); reload++ }.onFailure(fail)
    }
    Column {
        StatusChips(listOf("pending" to "অপেক্ষায়", "approved" to "মানা হয়েছে", "rejected" to "মানা হয়নি"), status) { status = it }
        Records(token, "/exits?status=$status&per_page=50", reload, fail) { x ->
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(x.name("employee"), fontWeight = FontWeight.Bold)
                    Text(listOf(x.optString("designation_label"), x.name("hub")).joinToString(" · "), fontSize = 13.sp)
                    Text("শেষ দিন ${x.optString("last_day")} · ${x.optString("reason_label")}", fontSize = 13.sp)
                    x.optString("note").takeIf { it.isNotBlank() && it != "null" }?.let { Text(it, fontSize = 13.sp) }
                    Text(x.optString("status_label") + if (x.optBoolean("late")) " · দেরি হচ্ছে" else "", fontSize = 13.sp, color = if (x.optBoolean("late")) Color(0xFFB3261E) else MaterialTheme.colorScheme.primary)
                    val can = x.optJSONObject("can")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (can?.optBoolean("decide") == true) {
                            Button(onClick = { deciding = x to true }) { Text("মানুন") }
                            OutlinedButton(onClick = { deciding = x to false }) { Text("মানবেন না") }
                        }
                        if (can?.optBoolean("withdraw") == true) TextButton(onClick = { act(x.optInt("id"), "withdraw", null) }) { Text("ফিরিয়ে নিন") }
                    }
                }
            }
        }
    }
    deciding?.let { (x, yes) ->
        Reason(if (yes) "${x.name("employee")}: মানবেন?" else "${x.name("employee")}: মানবেন না", needed = !yes,
            onDone = { note -> deciding = null; act(x.optInt("id"), if (yes) "approve" else "reject", note) }, onCancel = { deciding = null })
    }
}

@Composable
private fun Demands(token: String, perms: Set<String>, lists: JSONObject?, ok: (String) -> Unit, fail: (Throwable) -> Unit) {
    var status by remember { mutableStateOf("open") }
    var reload by remember { mutableStateOf(0) }
    var deciding by remember { mutableStateOf<Pair<JSONObject, Boolean>?>(null) }
    var asking by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun act(id: Int, what: String, note: String?) = scope.launch {
        runCatching { Api.post(token, "/demands/$id/$what", JSONObject().apply { if (!note.isNullOrBlank()) put("decision_note", note) }) }
            .onSuccess { ok(when (what) { "approve" -> "চাহিদা মানা হয়েছে।"; "reject" -> "চাহিদা মানা হয়নি।"; else -> "চাহিদা ফিরিয়ে নেওয়া হয়েছে।" }); reload++ }.onFailure(fail)
    }
    if (asking) { DemandForm(token, lists, onDone = { asking = false; ok(it); reload++ }, onCancel = { asking = false }, fail = fail); return }
    Column {
        StatusChips(listOf("open" to "চালু", "requested" to "হাবের অনুরোধ", "filled" to "পূরণ হয়েছে"), status) { status = it }
        if ("demands.request" in perms || "demands.manage" in perms) {
            Button(onClick = { asking = true }, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) { Text("নতুন লোক চাই") }
        }
        Records(token, "/demands?status=$status&per_page=50", reload, fail) { x ->
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("${x.optString("designation_label")} · ${x.optInt("quantity")} জন", fontWeight = FontWeight.Bold)
                    Text(listOf(x.name("hub"), "লাগবে ${x.optString("needed_by")}").joinToString(" · "), fontSize = 13.sp)
                    Text(x.optString("reason_label"), fontSize = 13.sp)
                    x.optJSONObject("progress")?.let { p -> Text("যোগ দিয়েছেন ${p.optInt("joined")}, বাকি ${p.optInt("remaining")}", fontSize = 13.sp) }
                    Text(x.optString("status_label") + if (x.optBoolean("past_due")) " · তারিখ পেরিয়েছে" else "", fontSize = 13.sp,
                        color = if (x.optBoolean("past_due")) Color(0xFFB3261E) else MaterialTheme.colorScheme.primary)
                    val can = x.optJSONObject("can")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (can?.optBoolean("decide") == true && x.optString("status") == "requested") {
                            Button(onClick = { deciding = x to true }) { Text("মানুন") }
                            OutlinedButton(onClick = { deciding = x to false }) { Text("মানবেন না") }
                        }
                        if (can?.optBoolean("withdraw") == true) TextButton(onClick = { act(x.optInt("id"), "withdraw", null) }) { Text("ফিরিয়ে নিন") }
                    }
                }
            }
        }
    }
    deciding?.let { (x, yes) ->
        Reason(if (yes) "চাহিদা মানবেন?" else "চাহিদা মানবেন না", needed = !yes, onDone = { note -> deciding = null; act(x.optInt("id"), if (yes) "approve" else "reject", note) }, onCancel = { deciding = null })
    }
}

@Composable
private fun DemandForm(token: String, lists: JSONObject?, onDone: (String) -> Unit, onCancel: () -> Unit, fail: (Throwable) -> Unit) {
    val hubs = lists?.optJSONArray("hubs")?.list().orEmpty().map { it.optInt("id").toString() to it.optString("name") }
    var hub by remember { mutableStateOf(hubs.singleOrNull()?.first) }
    var post by remember { mutableStateOf<String?>(null) }
    var count by remember { mutableStateOf("1") }
    var by by remember { mutableStateOf(LocalDate.now().plusDays(7).toString()) }
    var reason by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var twice by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onCancel)
    fun send(confirm: Boolean) {
        busy = true
        scope.launch {
            val body = JSONObject().put("hub_id", hub?.toInt()).put("designation", post).put("quantity", count.toIntOrNull() ?: 1).put("needed_by", by)
                .put("reason_type", reason).put("note", note).apply { if (confirm) put("confirm", 1) }
            runCatching { Api.post(token, "/demands", body) }.onSuccess { onDone("চাহিদা পাঠানো হয়েছে।") }
                .onFailure { e -> if ((e as? ApiError)?.field == "confirm") twice = e.message else fail(e) }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("নতুন লোক চাই", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        if (hubs.size > 1) Choice("হাব বাছুন", hubs, hub) { hub = it }
        Choice("পদবি বাছুন", lists?.optJSONObject("designations")?.pairs().orEmpty(), post) { post = it }
        OutlinedTextField(count, { count = it.filter(Char::isDigit).take(2) }, Modifier.fillMaxWidth(), label = { Text("কতজন") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
        OutlinedTextField(by, { by = it }, Modifier.fillMaxWidth(), label = { Text("কবের মধ্যে (বছর-মাস-দিন)") }, singleLine = true)
        Choice("কারণ বাছুন", lists?.optJSONObject("demand_reasons")?.pairs().orEmpty(), reason) { reason = it }
        OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("মন্তব্য") })
        Button(onClick = { send(false) }, enabled = !busy && hub != null && post != null && reason != null, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("পাঠান") }
        TextButton(onClick = onCancel, Modifier.fillMaxWidth()) { Text("বাদ দিন") }
    }
    twice?.let { m ->
        AlertDialog(onDismissRequest = { twice = null }, title = { Text("আগেই একটা চাহিদা আছে") }, text = { Text(m) },
            confirmButton = { Button(onClick = { twice = null; send(true) }) { Text("তবুও পাঠান") } }, dismissButton = { TextButton(onClick = { twice = null }) { Text("বাদ দিন") } })
    }
}
