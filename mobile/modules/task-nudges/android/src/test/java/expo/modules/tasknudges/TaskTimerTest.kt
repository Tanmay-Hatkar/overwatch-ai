package expo.modules.tasknudges

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskTimerTest {

    private val min = 60_000L
    private val t0 = 1_800_000_000_000L

    private fun countdown(minutes: Int = 180) = TimerState("c1", "Build", plannedMinutes = minutes, startedAtMillis = t0)
    private fun countUp() = TimerState("c1", "Build", plannedMinutes = null, startedAtMillis = t0)

    @Test
    fun `a countdown ends its planned length after the start`() {
        val timer = countdown(180)
        assertEquals(t0 + 180 * min, timer.endAtMillis(t0 + 10 * min))
        assertEquals(170 * min, timer.remainingMillis(t0 + 10 * min))
        assertEquals(t0 + 180 * min, timer.chronometerBaseMillis(t0))
    }

    @Test
    fun `pausing stops the clock and resuming carries on`() {
        val paused = countdown(60).pause(t0 + 20 * min)
        assertFalse(paused.isRunning)
        assertNull(paused.endAtMillis(t0 + 50 * min))
        assertEquals(40 * min, paused.remainingMillis(t0 + 50 * min))
        val resumed = paused.resume(t0 + 50 * min)
        assertEquals(t0 + 90 * min, resumed.endAtMillis(t0 + 50 * min))
    }

    @Test
    fun `more time in overtime counts from now`() {
        val over = countdown(30)
        val extended = over.extend(15, t0 + 40 * min)
        assertEquals(t0 + 55 * min, extended.endAtMillis(t0 + 40 * min))
    }

    @Test
    fun `plus thirty on a running countdown adds thirty`() {
        val extended = countdown(60).extend(30, t0 + 10 * min)
        assertEquals(t0 + 90 * min, extended.endAtMillis(t0 + 10 * min))
    }

    @Test
    fun `a count-up asks whether you're still on it after a long stretch`() {
        val timer = countUp()
        assertNull(timer.endAtMillis(t0))
        assertEquals(t0 + NudgeConstants.STILL_ON_IT_MINUTES * min, timer.checkAtMillis(t0 + 5 * min))
        val again = timer.stillOnIt(t0 + 95 * min)
        assertEquals(t0 + (95 + NudgeConstants.STILL_ON_IT_MINUTES) * min, again.checkAtMillis(t0 + 95 * min))
        assertEquals(t0, timer.chronometerBaseMillis(t0 + 5 * min))
    }

    @Test
    fun `a still-on-it check that was asked is not due again until another stretch has run`() {
        val askedAt = t0 + NudgeConstants.STILL_ON_IT_MINUTES * min
        val unanswered = countUp()
        assertEquals(askedAt + 30 * min, unanswered.checkAtMillis(askedAt + 30 * min))
        val asked = unanswered.stillOnIt(askedAt)
        assertEquals(askedAt + NudgeConstants.STILL_ON_IT_MINUTES * min, asked.checkAtMillis(askedAt + 30 * min))
    }

    @Test
    fun `actual minutes exclude pauses`() {
        val timer = countUp().pause(t0 + 25 * min).resume(t0 + 60 * min)
        assertEquals(40, timer.actualMinutes(t0 + 75 * min))
    }

    @Test
    fun `the timer guards distractions while it runs, not while paused or in overtime`() {
        assertEquals(t0 to t0 + 60 * min, countdown(60).guardWindow(t0 + min))
        assertNull(countdown(60).pause(t0 + min).guardWindow(t0 + 2 * min))
        assertNull(countdown(60).guardWindow(t0 + 61 * min))
        val upWindow = countUp().guardWindow(t0 + min)!!
        assertTrue(upWindow.second > t0 + 60 * min)
    }
}
