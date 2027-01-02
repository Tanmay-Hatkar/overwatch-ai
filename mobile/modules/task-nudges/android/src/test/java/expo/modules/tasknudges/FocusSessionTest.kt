package expo.modules.tasknudges

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a session that ended says about itself (ADR-0054). */
class FocusSessionTest {

    private val min = 60_000L

    private fun ended(minutes: Long? = 45, drifts: Int = 0, cameBack: Int = 0, watched: Boolean = true) =
        EndedSession("c1", "finish 3 job applications", minutes?.times(min), drifts, cameBack, watched, forgotten = false, endedAtMillis = 1_000L)

    private fun line(minutes: Long? = 45, drifts: Int = 0, cameBack: Int = 0, watched: Boolean = true) =
        SessionCopy.line(ended(minutes, drifts, cameBack, watched))

    @Test
    fun `the line gives the minutes, the drifts and the returns`() {
        assertEquals("45 minutes. Drifted twice, came back twice.", line(drifts = 2, cameBack = 2))
        assertEquals("45 minutes. Drifted once, came back once.", line(drifts = 1, cameBack = 1))
        assertEquals("45 minutes. Drifted 3 times, came back once.", line(drifts = 3, cameBack = 1))
    }

    @Test
    fun `a popup that was only dismissed is a drift without a return`() {
        assertEquals("45 minutes. Drifted once.", line(drifts = 1))
    }

    @Test
    fun `no drifts is only claimed when the popup was there to notice`() {
        assertEquals("45 minutes. No drifts.", line())
        assertEquals("45 minutes.", line(watched = false))
        assertEquals("45 minutes. Drifted once.", line(drifts = 1, watched = false))
    }

    @Test
    fun `minutes read right in the singular, past an hour and under a minute`() {
        assertEquals("1 minute.", line(1, watched = false))
        assertEquals("1 hour.", line(60, watched = false))
        assertEquals("1 hour 1 minute.", line(61, watched = false))
        assertEquals("2 hours 30 minutes.", line(150, watched = false))
        assertEquals("Less than a minute.", SessionCopy.line(ended(watched = false).copy(countedMillis = 20_000L)))
        assertEquals("25 minutes.", SessionCopy.line(ended(watched = false).copy(countedMillis = 25 * min + 20_000L)))
    }

    @Test
    fun `a forgotten timer with no known length counts no time`() {
        assertEquals("The timer was left running, so no time was counted. No drifts.", line(minutes = null))
        assertEquals("The timer was left running, so it was stopped and no time was counted.", SessionCopy.forgottenBody(ended(null)))
        assertEquals("The timer was left running, so it was stopped at 25 minutes.", SessionCopy.forgottenBody(ended(25)))
    }

    @Test
    fun `it survives storage, answered or not`() {
        for (session in listOf(ended(), ended(null, 2, 1, false).copy(forgotten = true, done = false), ended().copy(done = true))) {
            assertEquals(session, NudgeCodec.decodeEnded(NudgeCodec.encodeEnded(session)))
        }
        assertNull(NudgeCodec.decodeEnded(null))
        assertNull(NudgeCodec.decodeEnded("nope"))
    }

    @Test
    fun `an old summary goes stale, an open question never does`() {
        val later = 1_000L + NudgeConstants.SUMMARY_KEPT_HOURS * 60 * min + 1
        assertTrue(ended().copy(done = true).isStale(later))
        assertFalse(ended().copy(done = true).isStale(later - 1))
        assertFalse(ended().isStale(later * 10))
    }

    @Test
    fun `a summary answered days late is still shown from the answer on`() {
        val answeredAt = 1_000L + 72 * 60 * min
        val answered = ended().answered(done = true, now = answeredAt)
        assertEquals(true, answered.done)
        assertFalse(answered.isStale(answeredAt))
        assertTrue(answered.isStale(answeredAt + NudgeConstants.SUMMARY_KEPT_HOURS * 60 * min + 1))
    }

    @Test
    fun `the guard is told whether the session counts up`() {
        val countUp = NudgeCodec.encodeGuardBlock(TimerState("c", "Read", null, 1_000L), 1_000L, 2_000L)
        assertTrue(countUp.contains("\"countUp\":true"))
        assertTrue(NudgeCodec.encodeGuardBlock(TimerState("c", "Read", 5, 1_000L), 1_000L, 2_000L).contains("\"countUp\":false"))
    }

    @Test
    fun `one commitment decodes alone, and rubbish doesn't`() {
        assertEquals("a", NudgeCodec.decodeOne("""{"id":"a","text":"Write"}""")?.id)
        assertNull(NudgeCodec.decodeOne("""{"id":"a"}"""))
        assertNull(NudgeCodec.decodeOne("nope"))
    }
}
