package com.xzmteam.erp

import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** What a file from the site is called on the phone: Bangla stays Bangla. No Android in here, so it is tested by itself. */
object FileNames {
    /** The phone's disk takes 255 bytes, and a Bangla letter is three. */
    private const val MOST = 180

    /** A name the phone can keep: only what no disk takes is left out. */
    fun clean(name: String?, other: String = "file"): String {
        val s = (name ?: "").replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim().trimStart('.').trimEnd('.', ' ')
        if (s.trim('_').isEmpty()) return other
        if (s.toByteArray().size <= MOST) return s
        val end = s.substringAfterLast('.', "").takeIf { it.length in 1..8 }?.let { ".$it" } ?: ""
        var body = s.removeSuffix(end)
        while (body.isNotEmpty() && (body + end).toByteArray().size > MOST) body = body.dropLast(if (body.last().isLowSurrogate()) 2 else 1)
        return body.trimEnd() + end
    }

    /**
     * The name a download comes with: filename* (RFC 5987) first, then filename, then the last part of the address.
     * [end]: the ending for the file's type, for a name without one.
     */
    fun of(disposition: String?, url: String, end: String? = null): String {
        val d = disposition ?: ""
        val star = Regex("""filename\*\s*=\s*"?([\w-]*)'[^']*'([^;"\s]+)""", RegexOption.IGNORE_CASE).find(d)
            ?.destructured?.let { (set, text) -> percent(text, if (set.equals("iso-8859-1", true)) Charsets.ISO_8859_1 else Charsets.UTF_8) }
        val plain = (Regex("""filename\s*=\s*"((?:\\.|[^"\\])*)"""", RegexOption.IGNORE_CASE).find(d)?.groupValues?.get(1)?.replace(Regex("""\\(.)"""), "$1")
            ?: Regex("""filename\s*=\s*([^;"\s]+)""", RegexOption.IGNORE_CASE).find(d)?.groupValues?.get(1))
            ?.let { s -> whole(s).let { if (Regex("(%[0-9A-Fa-f]{2}){2,}").containsMatchIn(it)) percent(it) ?: it else it } }
        val path = url.substringBefore('#').substringBefore('?').substringAfter("://").substringAfter('/', "").trimEnd('/').substringAfterLast('/')
        val name = clean(star ?: plain ?: percent(path) ?: path, "file")
        return if (end.isNullOrBlank() || Regex("""\.[A-Za-z0-9]{1,8}$""").containsMatchIn(name)) name else "$name.$end"
    }

    /** A header's bytes read one by one (Ã, à¦…) put together again as the UTF-8 they are; anything else stays. */
    fun whole(s: String): String =
        if (s.none { it.code >= 0x80 } || s.any { it.code > 0xFF }) s else strict(s.toByteArray(Charsets.ISO_8859_1)) ?: s

    private fun strict(b: ByteArray): String? = runCatching {
        Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(b)).toString()
    }.getOrNull()

    private fun percent(s: String, set: java.nio.charset.Charset = Charsets.UTF_8): String? {
        val out = java.io.ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            val n = if (s[i] == '%' && i + 2 < s.length) s.substring(i + 1, i + 3).toIntOrNull(16) else null
            if (n != null) { out.write(n); i += 3 } else { out.write(s[i].toString().toByteArray(set)); i++ }
        }
        return if (set == Charsets.UTF_8) strict(out.toByteArray()) else String(out.toByteArray(), set)
    }
}
