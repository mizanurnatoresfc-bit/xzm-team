package com.xzmteam.erp

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The site's own colours (public/css/look.css, "--lk-…"), light and dark, so the app looks like xzmteam.com. */
@Immutable
data class Lk(
    val accent: Color, val deep: Color, val soft: Color, val on: Color, val line: Color, val card: Color, val alt: Color,
    val ink: Color, val muted: Color, val warn: Color, val bad: Color, val ask: Color, val askLine: Color, val bg: Color,
)

val LightLk = Lk(Color(0xFF00A884), Color(0xFF007A5F), Color(0xFFD2F6EA), Color(0xFF00694F), Color(0xFFCFDBE6), Color.White, Color(0xFFF5FAF8),
    Color(0xFF0B1A30), Color(0xFF4F5E73), Color(0xFF8A5600), Color(0xFFB32020), Color(0xFFFFFAF0), Color(0xFFEFC062), Color(0xFFF0F4F9))
val DarkLk = Lk(Color(0xFF00A884), Color(0xFF0B6B52), Color(0xFF12382F), Color(0xFF7BE3B0), Color(0xFF33415C), Color(0xFF18213A), Color(0xFF1B2742),
    Color(0xFFE3E8F4), Color(0xFFAAB6CC), Color(0xFFFFCF7A), Color(0xFFFF9D9D), Color(0xFF2C2616), Color(0xFF7A6028), Color(0xFF0F1628))

val LocalLk = staticCompositionLocalOf { LightLk }

/**
 * Light or dark, as on the site: light unless the person picks dark or "ফোনের মতো" (the site's key xzm.appearance.v2, same three words).
 * The pick is the app's and the site pages inside it follow it; a change on the site's own switch comes back here.
 */
object Appearance {
    var mode by androidx.compose.runtime.mutableStateOf("light")
        private set
    @Volatile var now = "light"   // for the page bridge, which is not on the main thread
        private set

    fun load(c: android.content.Context) = pick(c.getSharedPreferences("look", android.content.Context.MODE_PRIVATE).getString("mode", "light") ?: "light", null)

    fun pick(v: String, c: android.content.Context?) {
        val m = if (v == "dark" || v == "system") v else "light"
        mode = m; now = m
        c?.getSharedPreferences("look", android.content.Context.MODE_PRIVATE)?.edit()?.putString("mode", m)?.apply()
    }

    val label get() = when (mode) { "dark" -> "ডার্ক"; "system" -> "ফোনের মতো"; else -> "লাইট" }
    fun next(c: android.content.Context) = pick(when (mode) { "light" -> "dark"; "dark" -> "system"; else -> "light" }, c)
}

@Composable
fun SiteTheme(dark: Boolean? = null, content: @Composable () -> Unit) {
    val night = dark ?: when (Appearance.mode) { "dark" -> true; "system" -> isSystemInDarkTheme(); else -> false }
    val lk = if (night) DarkLk else LightLk
    val colors = (if (lk === DarkLk) darkColorScheme() else lightColorScheme()).copy(
        primary = lk.deep, onPrimary = Color.White, primaryContainer = lk.soft, onPrimaryContainer = lk.on, secondary = lk.accent,
        background = lk.bg, onBackground = lk.ink, surface = lk.card, onSurface = lk.ink, surfaceVariant = lk.alt, onSurfaceVariant = lk.muted,
        outline = lk.line, outlineVariant = lk.line, error = lk.bad,
    )
    androidx.compose.runtime.CompositionLocalProvider(LocalLk provides lk) {
        // Text outside a card takes the page's own ink, so a title stays readable in the phone's dark mode too.
        MaterialTheme(colorScheme = colors, shapes = Shapes(extraSmall = RoundedCornerShape(10.dp), small = RoundedCornerShape(10.dp), medium = RoundedCornerShape(12.dp), large = RoundedCornerShape(13.dp))) {
            androidx.compose.runtime.CompositionLocalProvider(androidx.compose.material3.LocalContentColor provides lk.ink, content = content)
        }
    }
}

/** A box of the site: white, a thin line round it, no shadow. */
@Composable
fun Box13(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, color: Color? = null, line: Color? = null, content: @Composable () -> Unit) {
    val lk = LocalLk.current
    Surface(
        modifier = modifier.fillMaxWidth().then(if (onClick != null) Modifier.clip(RoundedCornerShape(13.dp)).clickable(onClick = onClick) else Modifier),
        shape = RoundedCornerShape(13.dp), color = color ?: lk.card, border = BorderStroke(1.dp, line ?: lk.line),
    ) { content() }
}

/** The heading of a group of tiles, in the site's grey. */
@Composable
fun GroupTitle(text: String) {
    Text(text, Modifier.padding(start = 4.dp, top = 4.dp), color = LocalLk.current.muted, fontSize = 15.sp, fontWeight = FontWeight.Medium)
}

data class TileItem(val label: String, @DrawableRes val pic: Int, val says: String? = null, val n: Int? = null, val onClick: () -> Unit)

/** The home's picture tiles (partials/shop-tile): a picture of 52, the name under it, thin lines between, three a row. */
@Composable
fun Tiles(title: String?, items: List<TileItem>) {
    val lk = LocalLk.current
    Box13 {
        Column {
            if (title != null) {
                Text(title, Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 9.dp), color = lk.muted, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                Box(Modifier.fillMaxWidth().height(1.dp).background(lk.line))
            }
            items.chunked(3).forEachIndexed { r, row ->
                if (r > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(lk.line))
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    (0 until 3).forEach { i ->
                        if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(lk.line))
                        val t = row.getOrNull(i)
                        Box(Modifier.weight(1f).heightIn(min = 96.dp).then(if (t != null) Modifier.clickable(onClick = t.onClick) else Modifier), contentAlignment = Alignment.Center) {
                            if (t != null) {
                                Column(Modifier.padding(vertical = 9.dp, horizontal = 3.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Image(painterResource(t.pic), null, Modifier.size(52.dp))
                                    Text(t.label, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = lk.ink, textAlign = TextAlign.Center, lineHeight = 17.sp)
                                    t.says?.let { Text(it, fontSize = 12.sp, color = lk.muted, textAlign = TextAlign.Center, lineHeight = 14.sp) }
                                }
                                t.n?.takeIf { it > 0 }?.let { n ->
                                    Text(n.toString(), Modifier.align(Alignment.TopEnd).padding(5.dp).background(Color(0xFFD32F2F), RoundedCornerShape(10.dp)).padding(horizontal = 6.dp),
                                        color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The site's main button: deep green, full width, 48 high. */
@Composable
fun MainButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth().heightIn(min = 52.dp), shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = LocalLk.current.deep)) { Text(text, fontSize = 17.sp, fontWeight = FontWeight.Bold) }
}

/** A picture of the site in a soft round box, as on the plate of the home. */
@Composable
fun Pic(@DrawableRes pic: Int, size: Int = 50) {
    Box(Modifier.size(size.dp).clip(RoundedCornerShape(13.dp)).background(LocalLk.current.soft), contentAlignment = Alignment.Center) {
        Image(painterResource(pic), null, Modifier.size((size - 4).dp))
    }
}

@Composable
fun Row2Line(name: String, value: String, strong: Boolean = false, color: Color? = null) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(name, Modifier.weight(1f), color = if (strong) LocalLk.current.ink else LocalLk.current.muted, fontWeight = if (strong) FontWeight.Bold else FontWeight.Normal)
        Text(value, fontWeight = if (strong) FontWeight.Bold else FontWeight.Medium, color = color ?: LocalLk.current.ink)
    }
}

