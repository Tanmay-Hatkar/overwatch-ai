package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A running task timer counts as a guarded block (ADR-0044). */
class TimerBlockTest {

    private val json = """{"id":"c1","text":"Build","startMillis":1000,"endMillis":5000}"""

    @Test
    fun `the timer's block decodes like a plan block`() {
        val block = FocusPlanCodec.decodeTimerBlock(json)!!
        assertEquals(GuardedBlock("c1", "Build", null, 1000L, 5000L), block)
        assertNull(FocusPlanCodec.decodeTimerBlock(null))
        assertNull(FocusPlanCodec.decodeTimerBlock("nope"))
    }

    @Test
    fun `a distraction during a running timer is caught even with no planned block`() {
        val plan = FocusPlan(emptyList(), setOf("com.google.android.youtube")).withBlock(FocusPlanCodec.decodeTimerBlock(json))
        assertTrue(FocusRules.isDistracting("com.google.android.youtube", 2000L, plan))
        assertEquals(plan, plan.withBlock(null))
    }
}
