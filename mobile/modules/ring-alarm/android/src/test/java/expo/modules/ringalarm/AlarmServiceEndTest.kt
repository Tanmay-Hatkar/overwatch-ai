package expo.modules.ringalarm

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When the ringing service ends (ADR-0050), against Android's documented rules for a started foreground service. */
class AlarmServiceEndTest {

    /**
     * Android's side: starts are numbered and delivered later, stopSelf(id)
     * does nothing unless id is the newest start, and stopping a service that
     * still owes startForeground() is fatal.
     */
    private class Phone(var ringing: Int) {
        var isRunning = false
        private var newest = 0
        private var owed = 0
        private val end = AlarmServiceEnd({ ringing > 0 }, ::stopSelf)

        fun start() {
            isRunning = true
            newest++
            owed++
        }

        fun deliver() {
            owed--
            end.onForeground(newest - owed)
        }

        /** One ringing alarm was stopped, snoozed or given up. */
        fun answerOne() {
            ringing--
            if (ringing > 0) start() else end.stopIfQuiet()
        }

        private fun stopSelf(startId: Int) {
            if (startId != newest) return
            if (owed > 0) throw AssertionError("ForegroundServiceDidNotStartInTimeException")
            isRunning = false
        }
    }

    @Test
    fun `the last two alarms answered at once end it only after the start between them`() {
        val phone = Phone(ringing = 2)
        phone.start()
        phone.deliver()
        phone.answerOne()
        phone.answerOne()
        assertTrue(phone.isRunning)
        phone.deliver()
        assertFalse(phone.isRunning)
    }

    @Test
    fun `an alarm answered before the service first ran still ends it`() {
        val phone = Phone(ringing = 1)
        phone.start()
        phone.answerOne()
        assertTrue(phone.isRunning)
        phone.deliver()
        assertFalse(phone.isRunning)
    }

    @Test
    fun `it goes on until the last alarm is answered, then ends at once`() {
        val phone = Phone(ringing = 2)
        phone.start()
        phone.deliver()
        phone.answerOne()
        phone.deliver()
        assertTrue(phone.isRunning)
        phone.answerOne()
        assertFalse(phone.isRunning)
    }
}
