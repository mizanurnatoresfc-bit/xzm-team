package com.xzmteam.erp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

/** The site's last 50 notifications of this person; a tap opens the page it is about. */
@Composable
fun NewsScreen(token: String, onOpen: (String) -> Unit, onHome: () -> Unit, onSignedOut: () -> Unit) {
    val lk = LocalLk.current
    var list by remember { mutableStateOf<List<JSONObject>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    BackHandler(onBack = onHome)
    LaunchedEffect(Unit) {
        runCatching { Api.get(token, "/notices").getJSONArray("data").let { a -> (0 until a.length()).map { a.getJSONObject(it) } } }
            .onSuccess { list = it }.onFailure { if ((it as? ApiError)?.status == 401) onSignedOut() else error = it.message }
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onHome) { Text("‹ হোম", fontWeight = FontWeight.Bold) }
            Text("খবর", fontWeight = FontWeight.Bold, fontSize = 18.sp)
        }
        LazyColumn(contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val l = list
            when {
                l == null -> item { Text(error ?: "লোড হচ্ছে…", color = lk.muted) }
                l.isEmpty() -> item { Text("এখনো কোনো খবর নেই।", color = lk.muted) }
                else -> items(l) { n ->
                    Box13(onClick = { onOpen(n.optString("url", "/dashboard")) }) {
                        Column(Modifier.padding(12.dp)) {
                            Text(n.optString("title"), fontWeight = FontWeight.Bold, color = lk.ink)
                            Text(n.optString("body"), fontSize = 14.sp, color = lk.ink)
                            Text(when_(n.optString("at")), fontSize = 12.sp, color = lk.muted)
                        }
                    }
                }
            }
        }
    }
}

/** "28/12/2026 5:40 PM" in Dhaka's time, in Bangla digits. */
private fun when_(at: String): String = runCatching {
    java.time.OffsetDateTime.parse(at).atZoneSameInstant(java.time.ZoneId.of("Asia/Dhaka"))
        .format(java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy h:mm a", java.util.Locale.US))
}.getOrDefault(at).let(::bn)
