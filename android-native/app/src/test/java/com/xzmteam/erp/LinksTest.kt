package com.xzmteam.erp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Who may use what the app gives a page. */
class LinksTest {
    @Test fun `the site's own addresses and no other`() {
        listOf("https://xzmteam.com", "https://xzmteam.com/dashboard?all=1#x", "https://new.xzmteam.com/here", "https://xzmteam.com/a?q=ক খ")
            .forEach { assertTrue(it, Links.isSite(it, "")) }
        listOf("http://xzmteam.com/", "https://xzmteam.com.evil.test/", "https://evilxzmteam.com/", "https://xzmteam.com@evil.test/", "https://evil.test/?https://xzmteam.com",
            "https://xzmteam.com:8443/", "javascript:alert(1)", "file:///data/data", "about:blank", "", null).forEach { assertFalse("$it", Links.isSite(it, "")) }
    }

    @Test fun `a demo build knows only its own site`() {
        assertTrue(Links.isSite("http://localhost:8100/login", "http://localhost:8100"))
        assertFalse(Links.isSite("https://xzmteam.com/login", "http://localhost:8100"))
        assertFalse(Links.isSite("http://localhost:8100/login", ""))
    }

    @Test fun `where back leaves the app and what is not opened again`() {
        assertTrue(listOf(null, "/", "/dashboard", "/dashboard/", "/login").all { Links.isTop(it) })
        assertFalse(Links.isTop("/here"))
        assertFalse(Links.worthKeeping("/password/first"))
        assertTrue(Links.worthKeeping("/here"))
    }

    @Test fun `a router's address, not the one Android hides it with`() {
        assertEquals("a4:2b:b0:11:22:33", Wifi.real("A4:2B:B0:11:22:33"))
        listOf("02:00:00:00:00:00", "00:00:00:00:00:00", "any", null).forEach { assertNull(Wifi.real(it)) }
    }
}
