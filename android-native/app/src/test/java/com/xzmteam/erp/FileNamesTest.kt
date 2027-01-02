package com.xzmteam.erp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FileNamesTest {
    private val site = "https://xzmteam.com/day-sheet/pdf?hub=1"

    @Test fun `a Bangla name comes whole, however the site sends it`() {
        val name = "দিনের হিসাব ০২-০১.pdf"
        val coded = java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20")
        assertEquals(name, FileNames.of("attachment; filename=\"dinner.pdf\"; filename*=UTF-8''$coded", site))
        assertEquals(name, FileNames.of("attachment; filename*=utf-8''$coded; filename=dinner.pdf", site))
        assertEquals(name, FileNames.of("attachment; filename=\"$name\"", site))
        assertEquals(name, FileNames.of("attachment; filename=\"${String(name.toByteArray(), Charsets.ISO_8859_1)}\"", site))   // as Android hands the header over
        assertEquals(name, FileNames.of("attachment; filename=\"$coded\"", site))
    }

    @Test fun `without a name the address tells it, with the ending of its type`() {
        assertEquals("sheet.xlsx", FileNames.of(null, "https://xzmteam.com/files/sheet.xlsx?x=1"))
        assertEquals("pdf.pdf", FileNames.of(null, site, "pdf"))
        assertEquals("হিসাব.pdf", FileNames.of("attachment", "https://xzmteam.com/f/%E0%A6%B9%E0%A6%BF%E0%A6%B8%E0%A6%BE%E0%A6%AC", "pdf"))
        assertEquals("file.pdf", FileNames.of(null, "https://xzmteam.com/", "pdf"))
        assertEquals("report.pdf", FileNames.of("attachment; filename=report.pdf", site, "bin"))
    }

    @Test fun `only what a disk can not take goes`() {
        assertEquals("ভাউচার_১২.png", FileNames.clean("ভাউচার/১২.png"))
        assertEquals("_.._x.sh", FileNames.clean("/../x.sh"))
        assertEquals("env", FileNames.clean("..env"))
        assertEquals("file", FileNames.clean("///"))
        assertEquals("picture.png", FileNames.clean(null, "picture.png"))
        assertEquals("café.pdf", FileNames.whole("café.pdf"))   // no UTF-8 read byte by byte
        val long = FileNames.clean("হি".repeat(200) + ".pdf")
        assertTrue(long.endsWith(".pdf") && long.toByteArray().size <= 180)
    }
}
