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
    fun `a pause keeps the time it began until the timer runs again`() {
        val paused = countdown(60).pause(t0 + 20 * min)
        assertEquals(t0 + 20 * min, paused.pause(t0 + 30 * min).pausedAtMillis)
        assertNull(countdown(60).pausedAtMillis)
        assertNull(paused.resume(t0 + 50 * min).pausedAtMillis)
        assertNull(paused.extend(15, t0 + 50 * min).pausedAtMillis)
        assertNull(countUp().pause(t0 + min).extend(15, t0 + 2 * min).pausedAtMillis)
    }

    @Test
    fun `more time in overtime counts from now`() {
        val over = countdown(30)
        val extended = over.extend(15, t0 + 40 * min)
        assertEquals(t0 + 55 * min, extended.endAtMillis(t0 + 40 * min))
    }

    @Test
    fun `unanswered minutes after the end are never counted`() {
        assertEquals(25 * min, countdown(25).countedMillis(t0 + 54 * min))
        assertEquals(25 * min, countdown(25).pause(t0 + 40 * min).countedMillis(t0 + 50 * min))
    }

    @Test
    fun `a countdown ended early counts the minutes run`() {
        assertEquals(10 * min, countdown(25).countedMillis(t0 + 10 * min))
        assertEquals(20 * min, countdown(25).pause(t0 + 10 * min).resume(t0 + 30 * min).countedMillis(t0 + 40 * min))
    }

    @Test
    fun `adding time in overtime counts the added time, not the overtime before it`() {
        val extended = countdown(25).extend(15, t0 + 45 * min)
        assertEquals(30 * min, extended.countedMillis(t0 + 50 * min))
        assertEquals(40 * min, extended.countedMillis(t0 + 80 * min))
        assertEquals(40 * min, extended.countedWhenForgotten())
    }

    @Test
    fun `a count-up has no length to stop counting at`() {
        assertEquals(100 * min, countUp().countedMillis(t0 + 100 * min))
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
        val asked = unanswered.asked(askedAt)
        assertEquals(askedAt + NudgeConstants.STILL_ON_IT_MINUTES * min, asked.checkAtMillis(askedAt + 30 * min))
    }

    @Test
    fun `the timer guards distractions while it runs, not while paused or in overtime`() {
        assertEquals(t0 to t0 + 60 * min, countdown(60).guardWindow(t0 + min))
        assertNull(countdown(60).pause(t0 + min).guardWindow(t0 + 2 * min))
        assertNull(countdown(60).guardWindow(t0 + 61 * min))
        val upWindow = countUp().guardWindow(t0 + min)!!
        assertTrue(upWindow.second > t0 + 60 * min)
    }

    @Test
    fun `pausing and adding time keep the same guarded block, so Take 5 minutes stays used`() {
        val resumed = countdown(60).pause(t0 + 10 * min).resume(t0 + 20 * min)
        assertEquals(t0 to t0 + 70 * min, resumed.guardWindow(t0 + 21 * min))
        assertEquals(countdown(60).guardKey, resumed.extend(15, t0 + 30 * min).guardKey)
    }

    private val afterEnd = NudgeConstants.FORGOTTEN_AFTER_END_MINUTES
    private val countUpLimit = NudgeConstants.FORGOTTEN_COUNT_UP_MINUTES

    @Test
    fun `a countdown is forgotten a while after its end, and only its length counts`() {
        val timer = countdown(25)
        assertEquals(t0 + (25 + afterEnd) * min, timer.forgottenAtMillis(t0 + min))
        // The same answer hours later, as after a restart: it is in the past.
        assertEquals(t0 + (25 + afterEnd) * min, timer.forgottenAtMillis(t0 + 600 * min))
        assertEquals(25 * min, timer.countedWhenForgotten())
    }

    @Test
    fun `more time moves the forgotten limit and counts`() {
        val extended = countdown(25).extend(15, t0 + 10 * min)
        assertEquals(t0 + (40 + afterEnd) * min, extended.forgottenAtMillis(t0 + 11 * min))
        assertEquals(40 * min, extended.countedWhenForgotten())
    }

    @Test
    fun `a count-up is forgotten a long stretch after the last answer, and counts up to that answer`() {
        assertEquals(t0 + countUpLimit * min, countUp().forgottenAtMillis(t0 + min))
        assertNull(countUp().countedWhenForgotten())
        // Being asked is not an answer.
        assertEquals(t0 + countUpLimit * min, countUp().asked(t0 + 90 * min).forgottenAtMillis(t0 + 91 * min))
        val answered = countUp().stillOnIt(t0 + 95 * min)
        assertEquals(t0 + (95 + countUpLimit) * min, answered.forgottenAtMillis(t0 + 100 * min))
        assertEquals(95 * min, answered.countedWhenForgotten())
    }

    @Test
    fun `a paused timer is never forgotten, and the pause doesn't count against it`() {
        val paused = countUp().pause(t0 + 20 * min)
        assertNull(paused.forgottenAtMillis(t0 + 999 * min))
        assertEquals(t0 + (300 + countUpLimit) * min, paused.resume(t0 + 300 * min).forgottenAtMillis(t0 + 301 * min))
    }

    @Test
    fun `time run leaves out pauses`() {
        val timer = countUp().pause(t0 + 25 * min).resume(t0 + 60 * min)
        assertEquals(40 * min, timer.elapsedMillis(t0 + 75 * min))
    }
}
