package expo.modules.ringalarm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

/** When an alarm rings (ADR-0050), on a fixed clock in a zone whose clocks change on 2027-03-14. */
class AlarmPlanTest {

    private val zone: ZoneId = ZoneId.of("America/Toronto")

    private fun at(day: Int, hour: Int, minute: Int = 0, month: Int = 1): Long =
        LocalDateTime.of(2027, month, day, hour, minute).atZone(zone).toInstant().toEpochMilli()

    private fun alarm(due: Long, recurrence: String = "none") = AlarmItem("a", "Wake up", due, recurrence)

    private fun next(due: Long, recurrence: String, now: Long) = AlarmPlan.nextRing(alarm(due, recurrence), now, zone)

    @Test
    fun `a one-off rings at its time and never after it`() {
        assertEquals(at(4, 8), next(at(4, 8), "none", at(4, 7)))
        assertNull(next(at(4, 8), "none", at(4, 8)))
        assertNull(next(at(4, 8), "every_n_days", at(5, 8)))
    }

    @Test
    fun `a daily alarm rings the next day even if the server still has the old time`() {
        assertEquals(at(5, 8), next(at(4, 8), "daily", at(4, 8)))
        assertEquals(at(9, 8), next(at(4, 8), "daily", at(9, 7, 59)))
        assertEquals(at(10, 8), next(at(4, 8), "daily", at(9, 8, 1)))
        assertEquals(at(6, 8), next(at(6, 8), "daily", at(4, 9)))
    }

    @Test
    fun `a weekly alarm keeps its weekday`() {
        assertEquals(at(11, 8), next(at(4, 8), "weekly", at(4, 8)))
        assertEquals(at(18, 8), next(at(4, 8), "weekly", at(12, 6)))
    }

    @Test
    fun `eight o'clock stays eight o'clock when the clocks change`() {
        assertEquals(at(14, 8, month = 3), next(at(13, 8, month = 3), "daily", at(13, 9, month = 3)))
    }

    @Test
    fun `a Stop names the ring it ended, also past midnight, snoozed, or offline for days`() {
        fun ended(due: Long, recurrence: String, ring: Long) = AlarmPlan.occurrence(alarm(due, recurrence), ring, zone)
        assertEquals(at(4, 8), ended(at(4, 8), "none", at(4, 8, 10)))
        assertEquals(at(4, 8), ended(at(4, 8), "daily", at(4, 8)))
        assertEquals(at(4, 23, 55), ended(at(4, 23, 55), "daily", at(5, 0, 5)))
        assertEquals(at(6, 8), ended(at(4, 8), "daily", at(6, 8, 10)))
        assertEquals(at(11, 8), ended(at(4, 8), "weekly", at(11, 8, 10)))
        assertEquals(at(14, 8, month = 3), ended(at(13, 8, month = 3), "daily", at(14, 8, month = 3)))
    }

    @Test
    fun `a fresh list sets a new or moved alarm and keeps the rest`() {
        val item = alarm(at(4, 8))
        val set = AlarmPlan.remember(item, null, null, at(4, 7), zone)
        assertEquals(AlarmMemory(at(4, 8), at(4, 8)), set)
        assertEquals(set, AlarmPlan.remember(item, set, null, at(4, 7, 30), zone))
        assertEquals(at(4, 9), AlarmPlan.remember(alarm(at(4, 9)), set, null, at(4, 7), zone).setAtMillis)
    }

    @Test
    fun `a one-off that rang isn't set again by an old list`() {
        val item = alarm(at(4, 8))
        val rang = AlarmPlan.afterRing(item, at(4, 8), zone)
        assertNull(rang.setAtMillis)
        assertEquals(rang, AlarmPlan.remember(item, rang, null, at(4, 8, 1), zone))
    }

    @Test
    fun `a ring the phone was off for is still owed`() {
        for (recurrence in listOf("none", "daily")) {
            val item = alarm(at(4, 8), recurrence)
            val set = AlarmPlan.remember(item, null, null, at(4, 7), zone)
            assertEquals(at(4, 8), AlarmPlan.remember(item, set, null, at(4, 8, 3), zone).setAtMillis)
        }
        assertFalse(AlarmPlan.givesUp(at(4, 8), at(4, 8, 9)))
        assertTrue(AlarmPlan.givesUp(at(4, 8), at(4, 8, 10)))
    }

    @Test
    fun `with several ringing, the oldest goes quiet ten minutes after it began`() {
        val ringing = listOf(RingingAlarm("b", at(4, 8, 5), at(4, 8, 5)), RingingAlarm("a", at(4, 8), at(4, 8)))
        val quietAt = at(4, 8, 8) + AlarmPlan.giveUpDelay(ringing, at(4, 8, 8))
        assertTrue(quietAt in at(4, 8, 10)..at(4, 8, 10) + 1_000L)
        assertTrue(AlarmPlan.givesUp(at(4, 8), quietAt))
        assertFalse(AlarmPlan.givesUp(at(4, 8, 5), quietAt))
        assertTrue(AlarmPlan.giveUpDelay(ringing, at(4, 9)) in 0L..1_000L)
    }

    @Test
    fun `a past alarm this phone never had set is left alone`() {
        assertNull(AlarmPlan.remember(alarm(at(4, 8)), null, null, at(4, 9), zone).setAtMillis)
        assertEquals(at(5, 8), AlarmPlan.remember(alarm(at(1, 8), "daily"), null, null, at(4, 9), zone).setAtMillis)
    }

    @Test
    fun `a new or moved alarm whose time passed on its way to the phone rings at once`() {
        for (recurrence in listOf("none", "daily", "weekly", "every_n_days")) {
            val item = alarm(at(4, 8), recurrence)
            val owed = AlarmMemory(at(4, 8), at(4, 8))
            val justAfter = at(4, 8) + 500L
            assertEquals(owed, AlarmPlan.remember(item, null, null, justAfter, zone))
            val movedFrom = AlarmPlan.remember(alarm(at(4, 9), recurrence), null, null, at(4, 7), zone)
            assertEquals(owed, AlarmPlan.remember(item, movedFrom, null, justAfter, zone))
            assertEquals(owed, AlarmPlan.remember(item, owed, null, at(4, 8, 1), zone))
        }
    }

    @Test
    fun `a stopped one-off that is reopened minutes later stays quiet`() {
        val item = alarm(at(4, 8))
        val rung = AlarmPlan.withRing(emptyMap(), item, at(4, 8), at(4, 8), zone)
        // Done took it off the list, and its memory with it; Undo brings it back.
        val kept = AlarmPlan.recentRings(rung, at(4, 8, 2))
        val reopened = AlarmPlan.remember(item, null, kept["a"], at(4, 8, 4), zone)
        assertEquals(AlarmMemory(at(4, 8), null), reopened)
        assertEquals(at(4, 8, 3), AlarmPlan.remember(alarm(at(4, 8, 3)), null, kept["a"], at(4, 8, 4), zone).setAtMillis)
    }

    @Test
    fun `a stopped daily or weekly alarm put back to today rings next time, not again today`() {
        for ((recurrence, nextDay) in listOf("daily" to 5, "weekly" to 11)) {
            val today = alarm(at(4, 8), recurrence)
            val rang = AlarmPlan.afterRing(today, at(4, 8), zone)
            val rung = AlarmPlan.withRing(emptyMap(), today, at(4, 8), at(4, 8), zone)["a"]
            val movedOn = AlarmPlan.remember(alarm(at(nextDay, 8), recurrence), rang, rung, at(4, 8, 1), zone)
            assertEquals(at(nextDay, 8), movedOn.setAtMillis)
            val undone = AlarmPlan.remember(today, movedOn, rung, at(4, 8, 4), zone)
            assertEquals(AlarmMemory(at(4, 8), at(nextDay, 8)), undone)
        }
    }

    @Test
    fun `a daily alarm that rang offline stays quiet when the server catches up`() {
        val old = alarm(at(4, 8), "daily")
        val rang = AlarmPlan.afterRing(old, at(5, 8), zone)
        val rung = AlarmPlan.withRing(emptyMap(), old, at(5, 8), at(5, 8), zone)["a"]
        val caughtUp = AlarmPlan.remember(alarm(at(5, 8), "daily"), rang, rung, at(5, 8, 2), zone)
        assertEquals(AlarmMemory(at(5, 8), at(6, 8)), caughtUp)
    }

    @Test
    fun `a ring is remembered by the alarm's own time, for ten minutes`() {
        val item = alarm(at(4, 8), "daily")
        val rung = AlarmPlan.withRing(mapOf("old" to at(3, 8)), item, at(4, 8), at(4, 8), zone)
        assertEquals(mapOf("a" to at(4, 8)), rung)
        assertEquals(rung, AlarmPlan.recentRings(rung, at(4, 8, 9)))
        assertEquals(emptyMap<String, Long>(), AlarmPlan.recentRings(rung, at(4, 8, 10)))
        assertEquals(rung, AlarmPlan.withRing(emptyMap(), item, at(4, 8, 5), at(4, 8, 5), zone))
    }

    @Test
    fun `a snooze rings ten minutes on, survives a fresh list, and ends when the alarm is moved`() {
        val item = alarm(at(4, 8), "daily")
        val snoozed = AlarmPlan.snoozed(item, at(4, 8, 1))
        assertEquals(at(4, 8, 11), snoozed.setAtMillis)
        assertEquals(snoozed, AlarmPlan.remember(item, snoozed, null, at(4, 8, 5), zone))
        assertEquals(snoozed, AlarmPlan.remember(item, snoozed, null, at(4, 8, 12), zone))
        assertEquals(at(5, 8), AlarmPlan.afterRing(item, at(4, 8, 11), zone).setAtMillis)
        val moved = AlarmPlan.remember(alarm(at(5, 8), "daily"), snoozed, null, at(4, 8, 5), zone)
        assertEquals(AlarmMemory(at(5, 8), at(5, 8)), moved)
    }

    @Test
    fun `a one-off made daily after it rang is set again`() {
        val rang = AlarmPlan.afterRing(alarm(at(4, 8)), at(4, 8), zone)
        assertEquals(at(5, 8), AlarmPlan.remember(alarm(at(4, 8), "daily"), rang, null, at(4, 9), zone).setAtMillis)
    }

    @Test
    fun `what is stored reads back, and rubbish reads as empty`() {
        val items = listOf(alarm(at(4, 8), "daily"), AlarmItem("b", "Tea \"now\"", at(4, 9), "none"))
        assertEquals(items, AlarmCodec.decodeItems(AlarmCodec.encodeItems(items)))
        val memory = mapOf("a" to AlarmMemory(1L, 2L, snoozed = true), "b" to AlarmMemory(3L, null))
        assertEquals(memory, AlarmCodec.decodeMemory(AlarmCodec.encodeMemory(memory)))
        val ringing = listOf(RingingAlarm("a", 1L, 2L))
        assertEquals(ringing, AlarmCodec.decodeRinging(AlarmCodec.encodeRinging(ringing)))
        val rung = mapOf("a" to at(4, 8), "b" to 1L)
        assertEquals(rung, AlarmCodec.decodeRung(AlarmCodec.encodeRung(rung)))
        val events = listOf(AlarmEvent("a", "stop", 5L, 4L, 0L), AlarmEvent("b", "rang", 6L, 6L, 40L))
        assertEquals(events, AlarmCodec.decodeEvents(AlarmCodec.encodeEvents(events)))
        for (bad in listOf(null, "", "nope", "[1]")) {
            assertTrue(AlarmCodec.decodeItems(bad).isEmpty())
            assertTrue(AlarmCodec.decodeMemory(bad).isEmpty())
            assertTrue(AlarmCodec.decodeRung(bad).isEmpty())
        }
    }
}
