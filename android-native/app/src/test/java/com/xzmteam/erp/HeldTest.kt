package com.xzmteam.erp

import org.junit.Assert.assertEquals
import org.junit.Test

class HeldTest {
    private val form = """{"page":"/id-requests/create?hub=1","who":"form","data":{"v":[["name",0,"নমুনা",""]]}}"""

    @Test fun `what a page held comes back once, and only to that page`() {
        val h = Held()
        h.back(form)
        assertEquals("", h.give("/dashboard"))
        assertEquals(form, h.give("/id-requests/create?hub=1"))
        assertEquals("", h.give("/id-requests/create?hub=1"))
        assertEquals(form, h.now)   // closed once more behind the camera: still there
    }

    @Test fun `nothing held, too much held, or signed out`() {
        val h = Held()
        h.back(null)
        assertEquals("", h.give("/"))
        h.keep("x".repeat(100_001))
        assertEquals("", h.now)
        h.keep(form); h.back(form); h.forget()
        assertEquals("", h.now + h.give("/id-requests/create?hub=1"))
    }
}
