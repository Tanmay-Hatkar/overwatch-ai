package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.TimeZone

/** A running task timer counts as a guarded block (ADR-0044). */
class TimerBlockTest {

    private val json = """{"id":"c1","text":"Build","startMillis":1000,"endMillis":5000}"""

    @Test
    fun `the timer's block decodes like a plan block`() {
        val block = FocusPlanCodec.decodeTimerBlock(json)!!
        assertEquals(GuardedBlock("c1", "Build", null, 1000L, 5000L, session = true), block)
        assertNull(FocusPlanCodec.decodeTimerBlock(null))
        assertNull(FocusPlanCodec.decodeTimerBlock("nope"))
    }

    @Test
    fun `a distraction during a running timer is caught even with no planned block`() {
        val plan = FocusPlan(emptyList(), setOf("com.google.android.youtube")).withBlock(FocusPlanCodec.decodeTimerBlock(json))
        assertTrue(FocusRules.isDistracting("com.google.android.youtube", 2000L, plan))
        assertEquals(plan, plan.withBlock(null))
    }

    private val zone = ZoneId.of("America/New_York")

    private fun at(day: Int, hour: Int): Long =
        ZonedDateTime.of(2026, 12, day, hour, 0, 0, 0, zone).toInstant().toEpochMilli()

    @Test
    fun `a task finished on its notification is no longer guarded, before the app syncs`() {
        val plan = FocusPlan(
            listOf(
                GuardedBlock("study", "Study", null, at(28, 14), at(28, 16)),
                GuardedBlock("study", "Study", null, at(29, 14), at(29, 16)),
                GuardedBlock("prep", "Prep", null, at(28, 17), at(28, 18)),
            ),
            setOf("com.google.android.youtube"),
        )
        val left = plan.withoutClosed(FocusPlanCodec.decodeClosedOn("""{"study":"2026-12-28"}"""), TimeZone.getTimeZone(zone))
        assertFalse(FocusRules.isDistracting("com.google.android.youtube", at(28, 15), left))
        // A daily block still guards tomorrow, and other tasks are untouched.
        assertTrue(FocusRules.isDistracting("com.google.android.youtube", at(29, 15), left))
        assertTrue(FocusRules.isDistracting("com.google.android.youtube", at(28, 17), left))
    }

    @Test
    fun `a daily block is guarded again the same day once its closed entry is cleared`() {
        val plan = FocusPlan(listOf(GuardedBlock("study", "Study", null, at(28, 14), at(28, 16))), setOf("com.google.android.youtube"))
        fun guarded(closedOn: String) = FocusRules.isDistracting(
            "com.google.android.youtube",
            at(28, 15),
            plan.withoutClosed(FocusPlanCodec.decodeClosedOn(closedOn), TimeZone.getTimeZone(zone)),
        )
        assertFalse(guarded("""{"study":"2026-12-28"}"""))
        assertTrue(guarded("{}"))
    }

    @Test
    fun `last night's block closed after midnight leaves tonight's guarded`() {
        val lastNight = GuardedBlock("study", "Study", null, at(27, 23), at(28, 1))
        val tonight = GuardedBlock("study", "Study", null, at(28, 23), at(29, 1))
        val left = FocusPlan(listOf(lastNight, tonight), emptySet())
            .withoutClosed(FocusPlanCodec.decodeClosedOn("""{"study":"2026-12-27"}"""), TimeZone.getTimeZone(zone))
        assertEquals(listOf(tonight), left.blocks)
    }

    @Test
    fun `an unreadable closed list closes nothing`() {
        assertEquals(emptyMap<String, String>(), FocusPlanCodec.decodeClosedOn(null))
        assertEquals(emptyMap<String, String>(), FocusPlanCodec.decodeClosedOn("nope"))
        assertEquals(emptyMap<String, String>(), FocusPlanCodec.decodeClosedOn("""{"a":"soon"}"""))
    }
}
