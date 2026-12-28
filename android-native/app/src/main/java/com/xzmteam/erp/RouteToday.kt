package com.xzmteam.erp

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject

private fun JSONArray.rows() = (0 until length()).map { getJSONObject(it) }

/** "আমার রুট": today's areas in the order to go, and the Google Maps link that leads there from where the phone is. */
@Composable
fun RouteScreen(host: MainActivity, token: String, onSite: (String) -> Unit, onHome: () -> Unit, onSignedOut: () -> Unit) {
    var r by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    BackHandler(onBack = onHome)
    LaunchedEffect(reload) {
        runCatching { Api.get(token, "/my-route").getJSONObject("data") }.onSuccess { r = it; error = null }
            .onFailure { if ((it as? ApiError)?.status == 401) onSignedOut() else error = it.message }
    }
    fun maps(url: String) = runCatching { host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onHome) { Text("‹ হোম", fontWeight = FontWeight.Bold) }
            Text("আজকের রুট", Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = 18.sp)
            TextButton(onClick = { reload++ }) { Text("নতুন করে") }
        }
        val d = r
        if (d == null) {
            Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(error ?: "লোড হচ্ছে…")
                    if (error != null) Button(onClick = { reload++ }) { Text("আবার চেষ্টা করুন") }
                }
            }
            return@Column
        }
        LazyColumn(contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(d.optJSONObject("hub")?.optString("name").orEmpty(), fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        if (!d.optBoolean("rider")) Text("আপনার লগইনের সাথে কোনো রাইডারের তথ্য যুক্ত নেই। হাব ম্যানেজারকে জানান।")
                        if (d.optBoolean("off")) Text("আজ আপনার এলাকা অন্যদের দেওয়া হয়েছে।", color = Color(0xFF8A5A00))
                        d.optJSONArray("extra")?.rows()?.forEach { Text("আজ বাড়তি: ${it.optString("area")} (${it.optString("from")}-এর)", color = Color(0xFF8A5A00), fontSize = 14.sp) }
                        val km = d.optString("km").takeIf { it.isNotBlank() && it != "null" }
                        Text(listOfNotNull("পার্সেল ${d.optInt("parcels")}", km?.let { "পথ $it" }, d.optString("back").takeIf { it.isNotBlank() && it != "null" }?.let { "ফেরা $it" }).joinToString(" · "))
                    }
                }
            }
            d.optJSONArray("trips")?.rows()?.forEachIndexed { i, t ->
                item {
                    Button(onClick = { maps(t.optString("url")) }, Modifier.fillMaxWidth().height(52.dp)) {
                        Text(if (i == 0) "Google Maps-এ রাস্তা চালু করুন" else "পরের অংশ Google Maps-এ")
                    }
                }
            }
            itemsIndexed(d.optJSONArray("stops")?.rows().orEmpty()) { i, s ->
                Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("${i + 1}", Modifier.width(28.dp), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f)) {
                            Text(s.optString("name"), fontWeight = FontWeight.Bold)
                            Text("পার্সেল ${s.optInt("parcels")} · ${s.optString("km")}", fontSize = 13.sp)
                        }
                        TextButton(onClick = { maps("https://www.google.com/maps/dir/?api=1&destination=${s.optDouble("lat")},${s.optDouble("lng")}&travelmode=driving") }) { Text("যান") }
                    }
                }
            }
            val waiting = d.optJSONArray("waiting")?.rows().orEmpty()
            if (waiting.isNotEmpty()) item {
                Text("ম্যাপে জায়গা বসানো হয়নি: " + waiting.joinToString { "${it.optString("name")} (${it.optInt("parcels")})" }, fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onBackground.copy(alpha = .7f))
            }
            item { TextButton(onClick = { onSite("/my-route") }, Modifier.fillMaxWidth()) { Text("সাইটের পাতায় ম্যাপ দেখুন") } }
        }
    }
}
