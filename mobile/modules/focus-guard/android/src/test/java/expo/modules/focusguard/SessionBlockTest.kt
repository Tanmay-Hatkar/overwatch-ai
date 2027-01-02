package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The running session in the guard's plan, and its drift count (ADR-0054). */
class SessionBlockTest {

    private val youtube = "com.google.android.youtube"
    private val session = GuardedBlock("s", "Write", null, 1000L, 5000L, session = true)
    private val planned = GuardedBlock("p", "Study", null, 0L, 9000L)

    @Test
    fun `the running session wins over a planned block that began earlier`() {
        val plan = FocusPlan(listOf(planned), setOf(youtube)).withBlock(session)
        assertEquals(session, FocusRules.distractingBlock(youtube, 2000L, plan))
        assertEquals(planned, FocusRules.distractingBlock(youtube, 6000L, plan))
    }

    @Test
    fun `the session wins over the planned block saved for the same task`() {
        val saved = GuardedBlock("s", "Write", null, 900L, 5000L)
        assertEquals(session, FocusRules.activeBlock(2000L, listOf(saved, session)))
    }

    @Test
    fun `a guard test still comes first`() {
        val test = GuardedBlock("guard-test-1", "Guard test", "A test", 0L, 9000L)
        assertEquals(test, FocusRules.activeBlock(2000L, listOf(session, test, planned)))
    }

    @Test
    fun `ending a session frees its planned block, not a later one or another task's`() {
        val later = GuardedBlock("s", "Write", null, 7000L, 9000L)
        val plan = FocusPlan(listOf(GuardedBlock("s", "Write", null, 900L, 5000L), later, planned), setOf(youtube))
        assertEquals(listOf(later, planned), plan.withoutEnded(FocusPlanCodec.decodeEndedAt("""{"s":2000}""")).blocks)
        assertEquals(plan, plan.withoutEnded(FocusPlanCodec.decodeEndedAt("nope")))
        assertEquals(plan, plan.withoutEnded(FocusPlanCodec.decodeEndedAt("""{"s":"soon"}""")))
    }

    @Test
    fun `pausing a session also frees its planned block, and resuming guards the session again`() {
        val saved = GuardedBlock("s", "Write", null, 1000L, 5000L)
        val plan = FocusPlan(listOf(saved), setOf(youtube))
        assertNull(FocusRules.distractingBlock(youtube, 2000L, plan.withoutEnded(FocusPlanCodec.decodeEndedAt("""{"s":1500}""")).withBlock(null)))
        assertEquals(session, FocusRules.distractingBlock(youtube, 2000L, plan.withoutEnded(FocusPlanCodec.decodeEndedAt(null)).withBlock(session)))
    }

    @Test
    fun `another task's planned block stays guarded while a session is paused`() {
        val saved = GuardedBlock("s", "Write", null, 1000L, 5000L)
        val plan = FocusPlan(listOf(saved, planned), setOf(youtube))
            .withoutEnded(FocusPlanCodec.decodeEndedAt("""{"s":1500}"""))
        assertEquals(planned, FocusRules.distractingBlock(youtube, 2000L, plan))
    }

    @Test
    fun `a daily task paused today and left is guarded again tomorrow`() {
        val day = 24 * 60 * 60_000L
        val nine = 9 * 60 * 60_000L
        val today = GuardedBlock("s", "Write", null, nine, nine + 3_600_000L)
        val tomorrow = today.copy(startMillis = today.startMillis + day, endMillis = today.endMillis + day)
        val plan = FocusPlan(listOf(today, tomorrow), setOf(youtube))
            .withoutEnded(FocusPlanCodec.decodeEndedAt("""{"s":${nine + 600_000L}}"""))
        assertNull(FocusRules.distractingBlock(youtube, nine + 1_200_000L, plan))
        assertEquals(tomorrow, FocusRules.distractingBlock(youtube, nine + day, plan))
    }

    @Test
    fun `a session with no length decodes as counting up`() {
        val json = """{"id":"s","text":"Write","startMillis":1000,"endMillis":5000,"countUp":true}"""
        assertEquals(session.copy(countUp = true), FocusPlanCodec.decodeTimerBlock(json))
    }

    @Test
    fun `drifts and returns are counted apart and survive storage`() {
        val log = SessionLog("s@1000").drifted().drifted().returned()
        assertEquals(SessionLog("s@1000", drifts = 2, cameBack = 1), log)
        assertEquals(log, FocusPlanCodec.decodeSessionLog(FocusPlanCodec.encodeSessionLog(log)))
        assertNull(FocusPlanCodec.decodeSessionLog(null))
        assertNull(FocusPlanCodec.decodeSessionLog("nope"))
    }
}
