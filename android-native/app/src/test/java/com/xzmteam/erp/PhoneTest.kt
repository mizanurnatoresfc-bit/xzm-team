package com.xzmteam.erp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneTest {
    @Test fun twoQuestionsAtOnceEachGetTheirOwnAnswer() {
        val shown = mutableListOf<String>(); val heard = mutableListOf<String>()
        val t = Turns<String, Boolean> { shown += it }
        t.ask("notifications") { heard += "notifications $it" }
        t.ask("location") { heard += "location $it"; t.ask("camera") { ok -> heard += "camera $ok" } }
        assertEquals(listOf("notifications"), shown)   // the second waits
        t.answered(false)
        assertEquals(listOf("notifications", "location"), shown)
        t.answered(true)
        t.answered(true)
        assertEquals(listOf("notifications false", "location true", "camera true"), heard)
        t.answered(true)   // an answer nobody asked for
        assertEquals(3, heard.size)
    }

    @Test fun thePhonesTokenIsForgottenWhole() {
        assertEquals("cXyZ:APA91b-abc_1", Instant.sentPhone("cXyZ:APA91b-abc_1:12|secret"))
        assertNull(Instant.sentPhone(null))
    }

    @Test fun onlyPicturesTheSiteWouldRefuseAreMadeSmaller() {
        assertTrue(Photos.tooMuch("image/heic", 900_000))
        assertTrue(Photos.tooMuch("image/jpeg", 6_000_000))
        assertFalse(Photos.tooMuch("image/jpeg", 900_000))
        assertFalse(Photos.tooMuch("application/pdf", 9_000_000))
        assertFalse(Photos.tooMuch(null, 9_000_000))
    }
}
