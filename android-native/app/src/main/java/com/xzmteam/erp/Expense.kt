package com.xzmteam.erp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MenuAnchorType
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

private fun JSONArray.list(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

/**
 * "খরচ" in the app (owner, 29 Dec 2026: the whole app as the app's own screens): the site's own expense form and rules
 * (api/v1/expense-form, POST api/v1/expenses), with the receipt from the camera or the gallery.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExpenseScreen(host: MainActivity, token: String, hubId: Int?, day: String?, onSite: (String) -> Unit, onBack: () -> Unit, onSignedOut: () -> Unit) {
    val lk = LocalLk.current
    val scope = rememberCoroutineScope()
    var form by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var hub by remember { mutableStateOf(hubId) }
    var category by remember { mutableStateOf<JSONObject?>(null) }
    var person by remember { mutableStateOf<Int?>(null) }
    var vehicle by remember { mutableStateOf<Int?>(null) }
    var amount by remember { mutableStateOf("") }
    var purpose by remember { mutableStateOf("") }
    var receipt by remember { mutableStateOf<File?>(null) }
    var noReceipt by remember { mutableStateOf(false) }
    var paidTo by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf<String?>(null) }
    var request by remember { mutableStateOf(UUID.randomUUID().toString()) }
    BackHandler(onBack = onBack)

    LaunchedEffect(reload) {
        error = null
        runCatching { Api.get(token, "/expense-form" + listOfNotNull(hubId?.let { "hub=$it" }, day?.let { "day=$it" }).joinToString("&").let { if (it.isEmpty()) "" else "?$it" }) }
            .onSuccess { r -> r.getJSONObject("data").let { form = it; if (hub == null) hub = it.optInt("hub") } }
            .onFailure { if ((it as? ApiError)?.status == 401) onSignedOut() else error = if ((it as? ApiError)?.status == 403) "আপনার খরচ জমা দেওয়ার অনুমতি নেই।" else it.message }
    }

    fun send() {
        val f = form ?: return
        val c = category ?: run { error = "খরচের ক্যাটাগরি বাছুন।"; return }
        busy = true; error = null
        scope.launch {
            val fields = buildMap {
                put("request_id", request); put("hub_id", "${hub ?: f.optInt("hub")}"); put("category_id", "${c.getInt("id")}")
                put("day", f.getString("day")); put("amount", amount); put("purpose", purpose)
                person?.let { put("user_id", "$it") }
                vehicle?.let { put("vehicle_id", "$it") }
                if (noReceipt) { put("no_receipt", "1"); put("paid_to", paidTo) }
            }
            runCatching { Api.send("POST", "/expenses", token, fields, if (noReceipt) null else receipt, photoField = "receipt") }
                .onSuccess { r -> done = r.getJSONObject("data").optString("says"); host.site.forget() }
                .onFailure { if ((it as? ApiError)?.status == 401) onSignedOut() else error = it.message }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack) { Text("‹ পেছনে", fontWeight = FontWeight.Bold) }
            Text("খরচ জমা দিন", Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = 18.sp)
        }
        val f = form
        if (f == null) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(error ?: "লোড হচ্ছে…")
                    if (error != null) TextButton(onClick = { reload++ }) { Text("আবার চেষ্টা করুন") }
                }
            }
            return@Column
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            done?.let { said ->
                Box13(color = lk.soft, line = lk.accent) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(said, color = lk.deep, fontWeight = FontWeight.Bold)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            MainButton("আরেকটা খরচ") { done = null; amount = ""; purpose = ""; receipt = null; noReceipt = false; paidTo = ""; request = UUID.randomUUID().toString() }
                            OutlinedButton(onClick = onBack) { Text("দিনের হিসাবে ফিরুন") }
                        }
                    }
                }
                return@Column
            }
            Text("তারিখ: " + bn(f.getString("day")), color = lk.muted)
            val hubs = f.getJSONArray("hubs").list()
            if (hubs.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                hubs.forEach { h -> FilterChip(selected = hub == h.getInt("id"), onClick = { hub = h.getInt("id"); vehicle = null }, label = { Text(h.getString("name")) }) }
            }
            // Category
            var open by remember { mutableStateOf(false) }
            ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) {
                OutlinedTextField(category?.getString("name") ?: "", {}, readOnly = true, label = { Text("কিসের খরচ (ক্যাটাগরি)") },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) }, modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable))
                ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                    f.getJSONArray("categories").list().forEach { c ->
                        DropdownMenuItem(text = { Text(c.getString("name")) }, onClick = { category = c; open = false })
                    }
                }
            }
            val people = f.getJSONArray("people").list()
            if (people.isNotEmpty()) {
                var openP by remember { mutableStateOf(false) }
                ExposedDropdownMenuBox(expanded = openP, onExpandedChange = { openP = it }) {
                    OutlinedTextField(people.firstOrNull { it.getInt("id") == person }?.getString("name") ?: "আমার নিজের", {}, readOnly = true, label = { Text("কার খরচ") },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(openP) }, modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable))
                    ExposedDropdownMenu(expanded = openP, onDismissRequest = { openP = false }) {
                        DropdownMenuItem(text = { Text("আমার নিজের") }, onClick = { person = null; openP = false })
                        people.forEach { p -> DropdownMenuItem(text = { Text(p.getString("name")) }, onClick = { person = p.getInt("id"); openP = false }) }
                    }
                }
            }
            val codes = f.getJSONArray("vehicle_codes").let { a -> (0 until a.length()).map { a.getString(it) } }
            val vehicles = f.getJSONArray("vehicles").list()
            if (category?.optString("code") in codes && vehicles.isNotEmpty()) {
                Text("কোন গাড়ির", color = lk.muted, fontSize = 13.sp)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    vehicles.forEach { v -> FilterChip(selected = vehicle == v.getInt("id"), onClick = { vehicle = if (vehicle == v.getInt("id")) null else v.getInt("id") }, label = { Text(v.getString("name")) }) }
                }
            }
            OutlinedTextField(amount, { amount = it }, Modifier.fillMaxWidth(), label = { Text("টাকা") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
            OutlinedTextField(purpose, { purpose = it }, Modifier.fillMaxWidth(), label = { Text("কিসের খরচ লিখুন") }, singleLine = true)
            Row(Modifier.fillMaxWidth().clickable { noReceipt = !noReceipt }, verticalAlignment = Alignment.CenterVertically) {
                Checkbox(noReceipt, { noReceipt = it })
                Text("রসিদ নেই (অটো রসিদ হবে)")
            }
            if (noReceipt) OutlinedTextField(paidTo, { paidTo = it }, Modifier.fillMaxWidth(), label = { Text("কাকে টাকা দিয়েছেন (দোকান বা মানুষ)") }, singleLine = true)
            else OutlinedButton(onClick = { host.pickPhoto { receipt = it } }, Modifier.fillMaxWidth()) {
                Text(if (receipt == null) "📷 রসিদের ছবি তুলুন" else "রসিদের ছবি নেওয়া হয়েছে ✓ (বদলাতে চাপুন)")
            }
            error?.let { Box13(color = lk.ask, line = lk.askLine) { Text(it, Modifier.padding(14.dp), color = lk.warn) } }
            MainButton(if (busy) "জমা হচ্ছে…" else "খরচ জমা দিন", Modifier.fillMaxWidth(), enabled = !busy) { send() }
            TextButton(onClick = { onSite("/expenses/new" + (hub?.let { "?hub=$it" } ?: "")) }) { Text("সাইটের খরচের পাতা (তেলের স্লিপ, মাসের বিল)") }
        }
    }
}
