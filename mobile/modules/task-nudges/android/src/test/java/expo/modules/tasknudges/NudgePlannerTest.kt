package expo.modules.tasknudges

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * The planner's rules (ADR-0044), pinned on a fixed clock in a fixed zone.
 *
 * The first three tests are the regressions behind this change: a task
 * planned "for today" with no time, a date-only task saved after its 9 AM
 * default, and a routine missed yesterday all used to get no reminder.
 */
class NudgePlannerTest {

    private val zone: ZoneId = ZoneId.of("America/Toronto")
    private val today: LocalDate = LocalDate.of(2026, 12, 21)

    private fun at(hour: Int, minute: Int = 0, day: LocalDate = today): Long =
        LocalDateTime.of(day, java.time.LocalTime.of(hour, minute)).atZone(zone).toInstant().toEpochMilli()

    private fun item(
        id: String,
        dueAt: Long? = null,
        created: Long = at(7, 0, today.minusDays(1)),
        updated: Long = created,
        recurrence: String = "none",
        lead: Int = 0,
        mustDo: Boolean = false,
        duration: Int? = null,
        status: String = "open",
        phrase: String? = null,
        dueOn: LocalDate? = null,
        kind: String = "todo",
    ) = TaskItem(
        id = id,
        text = "Task $id",
        status = status,
        dueAtMillis = dueAt,
        durationMinutes = duration,
        recurrence = recurrence,
        reminderPhrase = phrase,
        leadMinutes = lead,
        mustDo = mustDo,
        createdAtMillis = created,
        updatedAtMillis = updated,
        dueOn = dueOn?.toString(),
        kind = kind,
    )

    private fun plan(
        items: List<TaskItem>,
        now: Long,
        state: PlannerState = PlannerState(),
        settings: NudgeSettings = NudgeSettings(),
        is24Hour: Boolean = false,
    ) = NudgePlanner.plan(items, now, zone, settings, state, is24Hour)

    private fun List<PlannedNudge>.on(day: LocalDate) = filter { NudgePlanner.localDate(it.fireAtMillis, zone) == day }

    // -- Alarms (ADR-0050) ----------------------------------------------------------

    @Test
    fun `an alarm never nudges, whenever it is due, however it repeats, starred or not`() {
        for (due in listOf(at(8), at(12), at(8, 0, today.minusDays(1)), at(8, 0, today.plusDays(1)))) {
            for (repeat in listOf("none", "daily", "weekly", "every_n_days")) {
                for (star in listOf(false, true)) {
                    val alarm = item("a", dueAt = due, recurrence = repeat, mustDo = star, kind = "alarm")
                    assertEquals("$repeat $star", emptyList<PlannedNudge>(), plan(listOf(alarm), now = at(9)))
                }
            }
        }
    }

    @Test
    fun `an alarm turned into a reminder nudges, and a nudge showing for a new alarm goes`() {
        val reminder = item("a", dueAt = at(12), kind = "reminder")
        assertTrue(plan(listOf(reminder), now = at(9)).isNotEmpty())
        val alarm = item("a", dueAt = at(12), kind = "alarm")
        assertTrue(NudgePlanner.nudgeOutdated(reminder, alarm, at(12), zone))
    }

    // -- Which occurrence a Done finished (ADR-0052) ----------------------------------

    @Test
    fun `a Done names the occurrence of the day it closed`() {
        val monday = at(9)
        val nextDay = today.plusDays(1)
        val daily = item("d", dueAt = monday, recurrence = "daily")
        assertEquals(monday, NudgePlanner.finishedOccurrence(daily, today, zone))
        // Offline since: the phone still has the old time, but this was the next day's nudge.
        assertEquals(at(9, 0, nextDay), NudgePlanner.finishedOccurrence(daily, nextDay, zone))
        // Finished before its day came.
        assertEquals(monday, NudgePlanner.finishedOccurrence(daily, today.minusDays(1), zone))

        val weekly = item("w", dueAt = monday, recurrence = "weekly")
        assertEquals(monday, NudgePlanner.finishedOccurrence(weekly, nextDay, zone))
        assertEquals(at(9, 0, today.plusDays(7)), NudgePlanner.finishedOccurrence(weekly, today.plusDays(7), zone))
    }

    @Test
    fun `a Done names the time itself for other tasks, never the lead, and nothing without a time`() {
        val nextDay = today.plusDays(1)
        assertEquals(at(9), NudgePlanner.finishedOccurrence(item("n", dueAt = at(9), recurrence = "every_n_days"), nextDay, zone))
        assertEquals(at(9), NudgePlanner.finishedOccurrence(item("l", dueAt = at(9), recurrence = "daily", lead = 15), today, zone))
        assertEquals(null, NudgePlanner.finishedOccurrence(item("u", recurrence = "daily"), today, zone))
        assertEquals(null, NudgePlanner.finishedOccurrence(null, today, zone))
    }

    // -- Day tasks: follow-ups with a day and no time (ADR-0049) --------------------

    @Test
    fun `a follow-up with no time never nudges, on its day, before it or after it`() {
        for (day in listOf(today, today.minusDays(1), today.plusDays(1))) {
            for (repeat in listOf("none", "every_n_days", "weekly", "daily")) {
                val followUp = item("f", dueOn = day, recurrence = repeat)
                assertEquals("$day $repeat", emptyList<PlannedNudge>(), plan(listOf(followUp), now = at(8)))
            }
        }
    }

    @Test
    fun `neither an earlier Later nor a star makes one nudge`() {
        val deferred = PlannerState(deferred = mapOf("f" to Deferral(at(16), null)))
        assertEquals(emptyList<PlannedNudge>(), plan(listOf(item("f", dueOn = today)), now = at(8), state = deferred))
        assertEquals(emptyList<PlannedNudge>(), plan(listOf(item("f", dueOn = today, mustDo = true)), now = at(8)))
    }

    @Test
    fun `a follow-up with a time still nudges at that time, and other untimed tasks keep their slot`() {
        val timed = item("timed", dueAt = at(14), recurrence = "every_n_days")
        val nudges = plan(listOf(timed, item("day", dueOn = today), item("untimed")), now = at(8)).on(today)
        assertEquals(setOf("timed", "untimed"), nudges.map { it.commitmentId }.toSet())
        assertEquals(at(14), nudges.single { it.commitmentId == "timed" }.fireAtMillis)
    }

    // -- On time, on the phone's clock (ADR-0047) ----------------------------------

    @Test
    fun `only times the user picked are marked to be on time`() {
        val later = PlannerState(deferred = mapOf("moved" to Deferral(at(16), at(10))))
        val nudges = plan(
            listOf(item("timed", dueAt = at(14)), item("moved", dueAt = at(10)), item("untimed")),
            now = at(8),
            state = later,
        ).on(today)
        assertEquals(mapOf("timed" to true, "moved" to true, "untimed" to false), nudges.associate { it.commitmentId to it.atChosenTime })
    }

    @Test
    fun `a must-do is on time at its own time, not at the app's later steps`() {
        val steps = plan(listOf(item("m", dueAt = at(14), mustDo = true)), now = at(8)).on(today)
        assertEquals(listOf(at(14)), steps.filter { it.atChosenTime }.map { it.fireAtMillis })
        assertTrue(steps.size > 1)
        val untimed = plan(listOf(item("m", mustDo = true)), now = at(8)).on(today)
        assertTrue(untimed.isNotEmpty() && untimed.none { it.atChosenTime })
    }

    @Test
    fun `the stop question is on time only at the must-do's own time`() {
        val asking = PlannerState(ladderAnchors = mapOf("m" to today.minusDays(2).toString()))
        val timed = item("m", dueAt = at(18, 32, today.minusDays(2)), recurrence = "daily", mustDo = true)
        fun ask(must: TaskItem, now: Long) = plan(listOf(must), now = now, state = asking).on(today).single()

        val onTime = ask(timed, now = at(8))
        assertEquals(NudgeKind.LADDER_STOP, onTime.kind)
        assertEquals(at(18, 32), onTime.fireAtMillis)
        assertTrue(onTime.atChosenTime)

        val movedToSlot = ask(timed, now = at(18, 40))
        assertEquals(NudgeKind.LADDER_STOP, movedToSlot.kind)
        assertEquals(at(19), movedToSlot.fireAtMillis)
        assertFalse(movedToSlot.atChosenTime)

        val untimed = ask(item("m", mustDo = true), now = at(8))
        assertEquals(NudgeKind.LADDER_STOP, untimed.kind)
        assertFalse(untimed.atChosenTime)
    }

    @Test
    fun `a must-do too late for the ladder still gets its own reminder`() {
        val lateOnes = listOf(
            item("m", dueAt = at(23, 15), mustDo = true),
            item("m", dueAt = at(23, 30), lead = 15, mustDo = true),
            item("m", dueAt = at(23, 15, today.minusDays(1)), recurrence = "daily", mustDo = true),
        )
        for (must in lateOnes) {
            val nudge = plan(listOf(must), now = at(20)).on(today).single()
            assertEquals(NudgeKind.TASK, nudge.kind)
            assertEquals(at(23, 15), nudge.fireAtMillis)
            assertTrue(nudge.atChosenTime)
        }
    }

    @Test
    fun `reminder text follows the phone's 12 or 24 hour clock`() {
        val task = listOf(item("t", dueAt = at(21, 5), duration = 15))
        val twelve = plan(task, now = at(8)).on(today).single().body.uppercase()
        val twentyFour = plan(task, now = at(8), is24Hour = true).on(today).single().body
        assertTrue(twelve, twelve.startsWith("9:05 PM – 9:20 PM"))
        assertTrue(twentyFour, twentyFour.startsWith("21:05 – 21:20"))
        val morning = plan(listOf(item("t", dueAt = at(9, 5))), now = at(8), is24Hour = true).on(today).single().body
        assertTrue(morning, morning.startsWith("09:05 "))
    }

    // -- Regressions -------------------------------------------------------------

    @Test
    fun `a task for today with no time gets a nudge today`() {
        val nudges = plan(listOf(item("xyz")), now = at(8)).on(today)
        assertEquals(listOf(at(9)), nudges.map { it.fireAtMillis })
        assertEquals(NudgeKind.TASK, nudges.single().kind)
    }

    @Test
    fun `a date-only task saved after its default time is caught up at the next slot`() {
        val saved = at(15)
        val nudges = plan(listOf(item("yt", dueAt = at(9), created = saved)), now = at(15, 1)).on(today)
        assertEquals(listOf(at(19)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `a routine missed yesterday still reminds today and tomorrow`() {
        val gym = item("gym", dueAt = at(7, 30, today.minusDays(2)), recurrence = "daily")
        val nudges = plan(listOf(gym), now = at(6))
        assertEquals(at(7, 30), nudges.on(today).single().fireAtMillis)
        assertEquals(at(7, 30, today.plusDays(1)), nudges.on(today.plusDays(1)).single().fireAtMillis)
    }

    // -- Timed tasks -------------------------------------------------------------

    @Test
    fun `a timed task gets one nudge at its time minus its lead`() {
        val nudges = plan(listOf(item("m", dueAt = at(15), lead = 15)), now = at(10)).on(today)
        assertEquals(listOf(at(14, 45)), nudges.map { it.fireAtMillis })
    }

    /** The body with the narrow no-break space newer JDKs put before AM/PM made plain. */
    private fun List<PlannedNudge>.bodyOn(day: LocalDate) = on(day).single().body.replace('\u202F', ' ')

    @Test
    fun `a moved task's nudge states its real time, not the one its saved phrase names`() {
        // The owner's case: made in chat for 9:15 PM, moved to 9:05 PM, phrase unchanged.
        val study = item("study", dueAt = at(21, 5), duration = 15, phrase = "You said you would study till 9:15")
        val body = plan(listOf(study), now = at(21, 2)).bodyOn(today)
        assertTrue(body, body.contains("9:05 PM – 9:20 PM"))
        assertFalse(body, body.contains("9:15"))
    }

    @Test
    fun `a nudge with a lead states when the task starts, not when the nudge fires`() {
        val call = item("call", dueAt = at(15), lead = 15, duration = 30)
        val body = plan(listOf(call), now = at(10)).bodyOn(today)
        assertTrue(body, body.contains("3:00 PM – 3:30 PM"))
        assertFalse(body, body.contains("now"))
    }

    @Test
    fun `a timed task with no length states its start`() {
        val body = plan(listOf(item("m", dueAt = at(15))), now = at(10)).bodyOn(today)
        assertTrue(body, body.startsWith("3:00 PM"))
        assertFalse(body, body.contains("–"))
    }

    @Test
    fun `a carried-over task doesn't repeat the phrase written for its old time`() {
        val report = item("report", dueAt = at(10, 0, today.minusDays(1)), phrase = "You said you'd do it at 9 — starting?")
        val body = plan(listOf(report), now = at(8)).bodyOn(today)
        assertFalse(body, body.contains("at 9"))
    }

    @Test
    fun `an untimed task keeps its own words unless they name a clock time`() {
        val keep = "You said you'd apply to 3 jobs today — how's it going?"
        assertEquals(keep, plan(listOf(item("a", phrase = keep)), now = at(8)).bodyOn(today))
        // Its time was cleared, but the phrase saved for that time stayed.
        for (stale in listOf("Calling mom at 3pm?", "Study till 9:15?", "Gym at 6 — going?", "Lunch at noon?", "Up by 7 a.m.?")) {
            val body = plan(listOf(item("b", phrase = stale)), now = at(8)).bodyOn(today)
            assertFalse(body, body == stale)
        }
    }

    @Test
    fun `a timed task whose time passed normally is not nudged again`() {
        val c = item("m", dueAt = at(9), created = at(8))
        assertTrue(plan(listOf(c), now = at(12)).on(today).isEmpty())
    }

    @Test
    fun `a weekly routine reminds only on its weekday`() {
        val weekly = item("w", dueAt = at(18, 0, today.minusDays(7)), recurrence = "weekly")
        val nudges = plan(listOf(weekly), now = at(8))
        assertEquals(listOf(at(18)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `a carried-over task gets a slot nudge for a few days, then rests`() {
        val recent = item("recent", dueAt = at(10, 0, today.minusDays(1)))
        val old = item("old", dueAt = at(10, 0, today.minusDays(NudgeConstants.CARRY_OVER_DAYS.toLong() + 1)))
        val nudges = plan(listOf(recent, old), now = at(8)).on(today)
        assertEquals(listOf("recent"), nudges.map { it.commitmentId })
    }

    @Test
    fun `untimed tasks rest after a week without being done`() {
        val stale = item("stale", created = at(8, 0, today.minusDays(NudgeConstants.PARK_AFTER_DAYS.toLong() + 1)))
        assertTrue(plan(listOf(stale), now = at(8)).on(today).isEmpty())
    }

    @Test
    fun `only open tasks are nudged`() {
        assertTrue(plan(listOf(item("d", status = "done"), item("a", status = "abandoned")), now = at(8)).isEmpty())
    }

    // -- Answered after midnight ---------------------------------------------------

    private val yesterday = today.minusDays(1)

    @Test
    fun `Later past midnight on last night's routine keeps tonight's own nudge`() {
        val due = at(23, 15, yesterday)
        val routine = item("r", dueAt = due, recurrence = "daily")
        val deferred = mapOf("r" to Deferral(at(0, 15), due))
        val before = plan(listOf(routine), now = at(23, 16, yesterday), state = PlannerState(deferred = deferred)).on(today)
        assertEquals(listOf(at(0, 15), at(23, 15)), before.map { it.fireAtMillis })
        val fired = setOf(NudgePlanner.laterKey("r", at(0, 15)))
        val after = plan(listOf(routine), now = at(8), state = PlannerState(firedKeys = fired, deferred = deferred)).on(today)
        assertEquals(listOf(at(23, 15)), after.map { it.fireAtMillis })
    }

    @Test
    fun `Later past midnight on an untimed routine keeps the new day's slot nudge`() {
        val routine = item("r", recurrence = "daily")
        val fired = setOf(NudgePlanner.taskKey("r", yesterday))
        val state = PlannerState(firedKeys = fired, deferred = mapOf("r" to Deferral(at(0, 30), null)))
        val nudges = plan(listOf(routine), now = at(23, 30, yesterday), state = state).on(today)
        assertEquals(listOf(at(0, 30), at(9)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `Later on today's routine still moves its only nudge of the day`() {
        val timed = item("t", dueAt = at(9), recurrence = "daily")
        val untimed = item("u", recurrence = "daily")
        val state = PlannerState(
            firedKeys = setOf(NudgePlanner.timeKey("t", at(9)), NudgePlanner.taskKey("u", today)),
            deferred = mapOf("t" to Deferral(at(10, 30), at(9)), "u" to Deferral(at(11), null)),
        )
        val nudges = plan(listOf(timed, untimed), now = at(9, 30), state = state).on(today)
        assertEquals(listOf("t" to at(10, 30), "u" to at(11)), nudges.map { it.commitmentId to it.fireAtMillis })
    }

    @Test
    fun `Done after midnight closes last night's routine, not tonight's`() {
        val timed = item("t", dueAt = at(23, 30, yesterday), recurrence = "daily")
        val untimed = item("u", recurrence = "daily")
        val now = at(0, 30)
        val closed = listOf(timed, untimed).associate { it.id to NudgePlanner.closedDay(it, now, zone).toString() }
        val nudges = plan(listOf(timed, untimed), now = now, state = PlannerState(closedOn = closed)).on(today)
        assertEquals(listOf("u" to at(9), "t" to at(23, 30)), nudges.map { it.commitmentId to it.fireAtMillis })
    }

    private data class LateSession(val name: String, val timer: TimerState, val now: Long, val ranAt: Long, val day: LocalDate)

    @Test
    fun `a session settles the day it last ran, however late it is ended or answered`() {
        val tomorrow = today.plusDays(1)
        val nine = item("r", dueAt = at(9, 0, yesterday), recurrence = "daily")
        val early = TimerState("r", "Write", 25, at(8, 40))
        val fromYesterday = TimerState("r", "Write", 25, at(9, 0, yesterday))
        val cases = listOf(
            LateSession("paused yesterday", fromYesterday.pause(at(9, 10, yesterday)), at(9, 10), at(9, 10, yesterday), yesterday),
            LateSession("paused before its time yesterday", TimerState("r", "Write", 25, at(8, 40, yesterday)).pause(at(8, 55, yesterday)), at(9, 10), at(8, 55, yesterday), yesterday),
            LateSession("forgotten yesterday", fromYesterday, at(9, 10), at(9, 25 + NudgeConstants.FORGOTTEN_AFTER_END_MINUTES, yesterday), yesterday),
            LateSession("resumed today", fromYesterday.pause(at(9, 10, yesterday)).resume(at(9, 5)), at(9, 10), at(9, 10), today),
            LateSession("started today", TimerState("r", "Write", 25, at(9)), at(9, 10), at(9, 10), today),
            LateSession("paused before its time today", early.pause(at(8, 55)), at(9, 5), at(8, 55), today),
        )
        for (case in cases) {
            val ranAt = case.timer.lastRanMillis(case.now)
            assertEquals(case.name, case.ranAt, ranAt)

            val day = NudgePlanner.closedDay(nine, NudgePlanner.answeredAt(nine, ranAt, case.now, zone), zone)
            assertEquals(case.name, case.day, day)
            assertEquals(case.name, at(9, 0, case.day), NudgePlanner.finishedOccurrence(nine, day, zone))

            // The guard frees a block that began by this instant.
            val settledAt = NudgePlanner.settledAt(ranAt, case.now, zone)
            assertTrue(case.name, at(9, 0, case.day) <= settledAt)
            assertTrue(case.name, at(9, 0, case.day.plusDays(1)) > settledAt)

            val fired = setOfNotNull(NudgePlanner.spentKey(nine, settledAt, zone))
            val nudges = plan(listOf(nine), now = case.now, state = PlannerState(firedKeys = fired))
            assertEquals(case.name, if (case.day == today) 0 else 1, nudges.on(today).size)
            assertEquals(case.name, 1, nudges.on(tomorrow).size)
        }
    }

    @Test
    fun `ending a session before the task's time leaves its nudge, and a late Yes closes a one-off now`() {
        val once = item("o", dueAt = at(9))
        assertEquals(null, NudgePlanner.spentKey(once, NudgePlanner.settledAt(at(8, 50), at(8, 55), zone), zone))
        assertEquals(at(9, 10), NudgePlanner.answeredAt(once, at(9, 10, yesterday), at(9, 10), zone))
    }

    @Test
    fun `Done otherwise closes today`() {
        val overdue = item("a", dueAt = at(9, 0, yesterday), recurrence = "daily")
        assertEquals(today, NudgePlanner.closedDay(overdue, at(9, 10), zone))
        // Moved to later today: the server rolls this very occurrence forward.
        assertEquals(today, NudgePlanner.closedDay(item("b", dueAt = at(15), recurrence = "daily"), at(9, 10), zone))
        assertEquals(today, NudgePlanner.closedDay(item("c", recurrence = "daily"), at(9, 10), zone))
        assertEquals(today, NudgePlanner.closedDay(item("d", dueAt = at(23, 30, yesterday)), at(0, 30), zone))
        assertEquals(today, NudgePlanner.closedDay(null, at(0, 30), zone))
    }

    @Test
    fun `a routine with no time done in the app is quiet for the rest of that day only`() {
        for (routine in listOf(item("plain", recurrence = "daily"), item("must", recurrence = "daily", mustDo = true))) {
            for (now in listOf(at(8), at(10))) {
                val open = plan(listOf(routine), now)
                assertTrue(routine.id, open.on(today).isNotEmpty())
                val day = NudgePlanner.closedInAppDay(routine, "done", now, zone)
                val done = plan(listOf(routine), now, PlannerState(closedOn = mapOf(routine.id to day.toString())))
                assertTrue(routine.id, done.on(today).isEmpty())
                assertEquals(open.on(today.plusDays(1)).map { it.key }, done.on(today.plusDays(1)).map { it.key })
                assertTrue(routine.id, done.on(today.plusDays(1)).isNotEmpty())
            }
        }
    }

    @Test
    fun `closing any other task in the app records no quiet day`() {
        val untimed = item("u", recurrence = "daily")
        assertEquals(null, NudgePlanner.closedInAppDay(untimed, "deleted", at(10), zone))
        assertEquals(null, NudgePlanner.closedInAppDay(untimed, "dropped", at(10), zone))
        assertEquals(null, NudgePlanner.closedInAppDay(item("t", dueAt = at(9), recurrence = "daily"), "done", at(10), zone))
        assertEquals(null, NudgePlanner.closedInAppDay(item("once"), "done", at(10), zone))
        assertEquals(null, NudgePlanner.closedInAppDay(null, "done", at(10), zone))
    }

    @Test
    fun `Later past midnight still comes on a day the task has no occurrence`() {
        val lastCarryDay = today.minusDays(1L + NudgeConstants.CARRY_OVER_DAYS)
        val tasks = listOf(
            item("weekly", dueAt = at(23, 15, yesterday), recurrence = "weekly"),
            item("carried", dueAt = at(10, 0, lastCarryDay)),
            item("parked", created = at(8, 0, yesterday.minusDays(NudgeConstants.PARK_AFTER_DAYS.toLong()))),
            item("must", dueAt = at(23, 15, yesterday), recurrence = "weekly", mustDo = true),
        )
        for (task in tasks) {
            val deferred = mapOf(task.id to Deferral(at(0, 15), task.dueAtMillis))
            val without = plan(listOf(task), now = at(23, 16, yesterday)).on(today)
            assertTrue(task.id, without.isEmpty())
            val nudges = plan(listOf(task), now = at(23, 16, yesterday), state = PlannerState(deferred = deferred)).on(today)
            assertEquals(task.id, listOf(at(0, 15)), nudges.map { it.fireAtMillis })
        }
    }

    // -- Missed while the phone was off ---------------------------------------------

    @Test
    fun `a nudge missed while the phone was off is caught up once`() {
        val task = item("m", dueAt = at(9, 5), duration = 15)
        val missed = plan(listOf(task), now = at(9, 10)).on(today).single()
        assertEquals(NudgePlanner.timeKey("m", at(9, 5)), missed.key)
        assertTrue(missed.fireAtMillis <= at(9, 10))
        val body = missed.body.replace('\u202F', ' ')
        assertTrue(body, body.contains("9:05 AM – 9:20 AM"))
        assertFalse(body, body.contains("do this now"))
        assertFalse(NudgePlanner.skipLate(missed.kind.wire, at(9, 10) - missed.fireAtMillis))
        val delivered = PlannerState(firedKeys = setOf(missed.key))
        assertTrue(plan(listOf(task), now = at(9, 11), state = delivered).on(today).isEmpty())
    }

    @Test
    fun `a routine's missed nudge is caught up, a nudge missed over two hours ago is not`() {
        val gym = item("gym", dueAt = at(9, 0, yesterday), recurrence = "daily")
        assertEquals(1, plan(listOf(gym), now = at(11)).on(today).size)
        assertTrue(plan(listOf(gym), now = at(11, 1)).on(today).isEmpty())
    }

    @Test
    fun `nothing is caught up for a task done, put off or saved after its time`() {
        val now = at(9, 30)
        fun nudged(task: TaskItem, state: PlannerState = PlannerState()) =
            plan(listOf(task), now, state).on(today).map { it.fireAtMillis }
        val gym = item("gym", dueAt = at(9, 0, yesterday), recurrence = "daily")
        assertTrue(nudged(item("a", dueAt = at(9), status = "done")).isEmpty())
        assertTrue(nudged(gym.copy(dueAtMillis = at(9, 0, today.plusDays(1)))).isEmpty())
        assertTrue(nudged(gym, PlannerState(closedOn = mapOf("gym" to today.toString()))).isEmpty())
        assertEquals(listOf(at(10)), nudged(gym, PlannerState(deferred = mapOf("gym" to Deferral(at(10), gym.dueAtMillis)))))
        assertEquals(listOf(at(14)), nudged(item("late", dueAt = at(9), created = at(9, 20))))
        assertEquals(listOf(at(14)), nudged(item("moved", dueAt = at(9), updated = at(9, 20))))
    }

    @Test
    fun `a Later missed while the phone was off is caught up once, up to two hours late`() {
        val tasks = listOf(
            item("one-off", dueAt = at(9)),
            item("untimed"),
            item("must", dueAt = at(9), mustDo = true),
            item("weekly", dueAt = at(9, 0, yesterday), recurrence = "weekly"),
        )
        for (task in tasks) {
            val nudged = setOf(
                NudgePlanner.timeKey(task.id, at(9)),
                NudgePlanner.taskKey(task.id, today),
                NudgePlanner.ladderKey(task.id, at(9)),
            )
            val state = PlannerState(firedKeys = nudged, deferred = mapOf(task.id to Deferral(at(10), task.dueAtMillis)))
            fun past(now: Long, state: PlannerState) = plan(listOf(task), now, state).filter { it.fireAtMillis <= now }

            val missed = past(at(10, 10), state).single()
            assertEquals(task.id, at(10), missed.fireAtMillis)
            assertEquals(NudgeKind.TASK, missed.kind)
            val body = missed.body.replace('\u202F', ' ')
            assertTrue(body, body.contains("10:00 AM"))
            assertFalse(body, body.contains("to now"))
            assertEquals(1, past(at(12), state).size)
            assertTrue(task.id, past(at(12, 1), state).isEmpty())
            assertTrue(task.id, past(at(10, 11), state.copy(firedKeys = nudged + missed.key)).isEmpty())
        }
    }

    @Test
    fun `a missed Later is not caught up once its task is done, moved or started`() {
        val task = item("m", dueAt = at(9))
        val state = PlannerState(
            firedKeys = setOf(NudgePlanner.timeKey("m", at(9))),
            deferred = mapOf("m" to Deferral(at(10), at(9))),
        )
        fun keys(task: TaskItem, state: PlannerState) = plan(listOf(task), at(10, 10), state).on(today).map { it.key }
        assertTrue(keys(task.copy(status = "done"), state).isEmpty())
        assertTrue(keys(task, state.copy(closedOn = mapOf("m" to today.toString()))).isEmpty())
        assertTrue(keys(task, state.copy(timerCommitmentId = "m")).isEmpty())
        assertEquals(listOf(NudgePlanner.timeKey("m", at(15))), keys(task.copy(dueAtMillis = at(15)), state))
    }

    @Test
    fun `a must-do already nudged at its time isn't caught up once its ladder ends`() {
        val must = item("must", dueAt = at(9, 0, today.minusDays(2)), recurrence = "daily", mustDo = true)
        for (key in listOf(NudgePlanner.stopKey("must", today), NudgePlanner.ladderKey("must", at(9)))) {
            val kept = PlannerState(firedKeys = setOf(key), kept = setOf("must"))
            assertTrue(plan(listOf(must), now = at(9, 5), state = kept).on(today).isEmpty())
        }
    }

    @Test
    fun `slot nudges and ladder steps are not caught up`() {
        val nudges = plan(listOf(item("u"), item("must", dueAt = at(9), mustDo = true)), now = at(9, 30)).on(today)
        assertTrue(nudges.all { it.fireAtMillis > at(9, 30) })
    }

    // -- Nudges already showing -----------------------------------------------------

    @Test
    fun `a showing nudge is outdated once its task is closed, gone or moved`() {
        val task = item("m", dueAt = at(21, 15))
        fun outdated(after: TaskItem?) = NudgePlanner.nudgeOutdated(task, after, at(21, 15), zone)
        assertTrue(outdated(null))
        assertTrue(outdated(task.copy(status = "done")))
        assertTrue(outdated(task.copy(dueAtMillis = at(21, 5))))
        assertTrue(outdated(task.copy(dueAtMillis = at(21, 15, today.plusDays(1)))))
        assertTrue(outdated(task.copy(dueAtMillis = null)))
        assertFalse(outdated(task.copy(text = "Renamed", updatedAtMillis = at(21, 16))))
    }

    @Test
    fun `a routine's showing nudge goes when its day is done, not when an earlier day is`() {
        val gym = item("gym", dueAt = at(9, 0, yesterday), recurrence = "daily")
        fun outdated(due: Long) = NudgePlanner.nudgeOutdated(gym, gym.copy(dueAtMillis = due), at(9), zone)
        assertTrue(outdated(at(9, 0, today.plusDays(1))))
        assertFalse(outdated(at(9)))
    }

    @Test
    fun `an untimed task's showing nudge goes when it is given a time or another day`() {
        val task = item("u")
        assertTrue(NudgePlanner.nudgeOutdated(task, task.copy(dueAtMillis = at(15)), at(9), zone))
        assertTrue(NudgePlanner.nudgeOutdated(task, task.copy(dueAtMillis = at(9, 0, today.plusDays(1))), at(9), zone))
    }

    // -- Moved by hand -------------------------------------------------------------

    /** The keys of [items]' nudges that would have gone off by [now], planned at [from]. */
    private fun firedBy(now: Long, from: Long, items: List<TaskItem>, state: PlannerState = PlannerState()) =
        plan(items, from, state).filter { it.fireAtMillis <= now }.map { it.key }.toSet()

    @Test
    fun `a task moved later the same day after its nudge fired is nudged at the new time`() {
        val fired = firedBy(at(9, 20), at(8), listOf(item("m", dueAt = at(9, 15))))
        val moved = item("m", dueAt = at(15), updated = at(9, 20))
        val nudges = plan(listOf(moved), now = at(9, 20), state = PlannerState(firedKeys = fired)).on(today)
        assertEquals(listOf(at(15)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `an untimed task given a time after its slot nudge is nudged then, and its slot nudge still counts`() {
        val fired = firedBy(at(9, 20), at(8), listOf(item("u")))
        val items = listOf(item("u", dueAt = at(15), updated = at(9, 20)), item("other"))
        val state = PlannerState(firedKeys = fired)
        val nudges = plan(items, now = at(9, 20), state = state, settings = NudgeSettings(dailyBudget = 1)).on(today)
        assertEquals(listOf("u" to at(15)), nudges.map { it.commitmentId to it.fireAtMillis })
    }

    @Test
    fun `a time set after a slot nudge is caught up once when missed`() {
        val fired = firedBy(at(9, 20), at(8), listOf(item("u")))
        assertEquals(setOf(NudgePlanner.taskKey("u", today)), fired)
        val timed = item("u", dueAt = at(15), updated = at(9, 20))
        fun keys(task: TaskItem, now: Long, state: PlannerState) = plan(listOf(task), now, state).on(today).map { it.key }

        val state = PlannerState(firedKeys = fired)
        val own = NudgePlanner.timeKey("u", at(15))
        assertEquals(listOf(own), keys(timed, at(15, 10), state))
        assertTrue(keys(timed, at(15, 11), state.copy(firedKeys = fired + own)).isEmpty())
        assertTrue(keys(timed, at(17, 1), state).isEmpty())
        assertTrue(keys(timed, at(15, 10), state.copy(closedOn = mapOf("u" to today.toString()))).isEmpty())
        assertTrue(keys(timed.copy(updatedAtMillis = at(15, 5)), at(15, 10), state).isEmpty())
    }

    @Test
    fun `editing a task after its nudge fired, without moving it, doesn't nudge again`() {
        val fired = firedBy(at(9, 20), at(8), listOf(item("m", dueAt = at(9, 15))))
        val renamed = item("m", dueAt = at(9, 15), updated = at(9, 20))
        assertTrue(plan(listOf(renamed), now = at(9, 20), state = PlannerState(firedKeys = fired)).on(today).isEmpty())
    }

    @Test
    fun `a time set after Later replaces the one Later chose`() {
        val deferred = mapOf("c" to Deferral(at(10, 30), dueAtMillis = at(9)))
        val moved = item("c", dueAt = at(15), updated = at(9, 40))
        for (now in listOf(at(9, 45), at(11))) {
            val nudges = plan(listOf(moved), now = now, state = PlannerState(deferred = deferred)).on(today)
            assertEquals(listOf(at(15)), nudges.map { it.fireAtMillis })
        }
    }

    @Test
    fun `a must-do moved later climbs its ladder from the new time`() {
        val fired = firedBy(at(11, 30), at(8), listOf(item("must", dueAt = at(9), mustDo = true)))
        assertEquals(2, fired.size)
        val moved = item("must", dueAt = at(13), updated = at(11, 30), mustDo = true)
        val deferred = mapOf("must" to Deferral(at(18), dueAtMillis = at(9)))
        val nudges = plan(listOf(moved), now = at(11, 30), state = PlannerState(firedKeys = fired, deferred = deferred)).on(today)
        assertEquals(listOf(at(13), at(15), at(17), at(20), at(21, 30)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `a must-do routine moved later after its stop question gets a quiet nudge, not the question again`() {
        val routine = item("must", dueAt = at(9, 0, today.minusDays(3)), recurrence = "daily", mustDo = true)
        val asking = PlannerState(ladderAnchors = mapOf("must" to today.minusDays(2).toString()))
        val fired = firedBy(at(9, 20), at(8), listOf(routine), asking)
        assertEquals(setOf(NudgePlanner.stopKey("must", today)), fired)
        val moved = routine.copy(dueAtMillis = at(15, 0, today.minusDays(3)), updatedAtMillis = at(9, 20))
        val nudges = plan(listOf(moved), now = at(9, 20), state = asking.copy(firedKeys = fired)).on(today)
        assertEquals(listOf(NudgeKind.TASK to at(15)), nudges.map { it.kind to it.fireAtMillis })
    }

    // -- Slots and budget ----------------------------------------------------------

    @Test
    fun `untimed tasks spread over the slots and respect the daily budget`() {
        val items = (1..5).map { item("u$it", created = at(7, it, today.minusDays(1))) }
        val nudges = plan(items, now = at(8)).on(today)
        assertEquals(NudgeConstants.DEFAULT_DAILY_BUDGET, nudges.size)
        assertEquals(listOf(at(9), at(14), at(19)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `an untimed task does not land on the same minute as a task set for that slot`() {
        // Found on the emulator: "Write script" at 9:00 and an untimed task both fired at 9:00.
        val items = listOf(item("script", dueAt = at(9), duration = 30), item("landlord"))
        val nudges = plan(items, now = at(6)).on(today).sortedBy { it.fireAtMillis }
        assertEquals(listOf("script" to at(9), "landlord" to at(14)), nudges.map { it.commitmentId to it.fireAtMillis })
    }

    @Test
    fun `a ladder step delivered long after its time is dropped, other nudges are not`() {
        // Found on the emulator: a clock jump delivered a whole day's ladder at once and
        // Android muted the app, swallowing the full-screen last call.
        val late = 45 * 60_000L
        assertTrue(NudgePlanner.skipLate(NudgeKind.LADDER.wire, late))
        assertFalse(NudgePlanner.skipLate(NudgeKind.LADDER.wire, 5 * 60_000L))
        assertFalse(NudgePlanner.skipLate(NudgeKind.TASK.wire, late))
        assertFalse(NudgePlanner.skipLate(NudgeKind.LADDER_STOP.wire, late))
        assertFalse(NudgePlanner.skipLate(NudgeKind.LADDER.wire, null))
    }

    @Test
    fun `a task made just now is not nudged in the same breath`() {
        val fresh = item("fresh", created = at(8, 50))
        assertEquals(listOf(at(14)), plan(listOf(fresh), now = at(8, 51)).on(today).map { it.fireAtMillis })
    }

    @Test
    fun `fired slot nudges use up the budget and are never repeated`() {
        val items = (1..4).map { item("u$it", created = at(7, it, today.minusDays(1))) }
        val fired = setOf(NudgePlanner.taskKey("u4", today), NudgePlanner.taskKey("u3", today))
        val nudges = plan(items, now = at(10), state = PlannerState(firedKeys = fired)).on(today)
        assertEquals(1, nudges.size)
        assertTrue(nudges.none { it.commitmentId == "u4" || it.commitmentId == "u3" })
    }

    /** Today's nudges at 9:05, after u5 of five untimed tasks got the 9:00 slot nudge and was then answered. */
    private fun restOfDay(state: PlannerState = PlannerState(), listed: List<String> = listOf("u1", "u2", "u3", "u4", "u5")) =
        plan(
            listed.map { item(it) },
            now = at(9, 5),
            state = state.copy(firedKeys = setOf(NudgePlanner.taskKey("u5", today))),
        ).on(today)

    @Test
    fun `a slot nudge answered with Done still counts against the budget`() {
        val nudges = restOfDay(PlannerState(closedOn = mapOf("u5" to today.toString())))
        assertEquals(listOf(at(14), at(19)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `a slot nudge answered with Later still counts against the budget`() {
        val nudges = restOfDay(PlannerState(deferred = mapOf("u5" to Deferral(at(10, 5), null))))
        assertEquals(listOf(at(10, 5), at(14), at(19)), nudges.map { it.fireAtMillis })
        assertEquals("u5", nudges.first().commitmentId)
    }

    @Test
    fun `a slot nudge answered with Start still counts against the budget`() {
        val nudges = restOfDay(PlannerState(timerCommitmentId = "u5"))
        assertEquals(listOf(at(14), at(19)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `a slot nudge whose task is gone from the list still counts against the budget`() {
        val nudges = restOfDay(listed = listOf("u1", "u2", "u3", "u4"))
        assertEquals(listOf(at(14), at(19)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `chosen times don't count against the budget`() {
        val timed = (1..4).map { item("t$it", dueAt = at(10 + it)) }
        val untimed = item("u")
        val nudges = plan(timed + untimed, now = at(8), settings = NudgeSettings(dailyBudget = 1)).on(today)
        assertEquals(5, nudges.size)
    }

    // -- Answers -------------------------------------------------------------------

    @Test
    fun `Later moves the day's nudge to the chosen time`() {
        val c = item("c", dueAt = at(9), created = at(8))
        val deferred = mapOf("c" to Deferral(at(10, 30), dueAtMillis = at(9)))
        val nudges = plan(listOf(c), now = at(9, 30), state = PlannerState(deferred = deferred)).on(today)
        assertEquals(listOf(NudgePlanner.laterKey("c", at(10, 30))), nudges.map { it.key })
    }

    @Test
    fun `a task closed from a notification stops, a routine only for that day`() {
        val oneOff = item("once")
        val routine = item("daily", dueAt = at(18, 0, today.minusDays(1)), recurrence = "daily")
        val closed = mapOf("once" to today.toString(), "daily" to today.toString())
        val nudges = plan(listOf(oneOff, routine), now = at(8), state = PlannerState(closedOn = closed))
        assertEquals(listOf("daily"), nudges.map { it.commitmentId }.distinct())
        assertTrue(nudges.on(today).isEmpty())
    }

    @Test
    fun `a one-off closed from a notification stays quiet until a fetched list shows it reopened`() {
        val routine = item("daily", dueAt = at(18, 0, today.minusDays(1)), recurrence = "daily")
        val closed = mapOf("once" to today.toString(), "daily" to today.toString(), "old" to today.minusDays(3).toString())
        val staleList = listOf(item("once"), routine, item("old", recurrence = "daily"))

        // Sent, but the stored list predates the write (a failed fetch, or the
        // app's own reload racing the worker): nothing is dropped but old days.
        val sentButStale = NudgePlanner.liveClosed(closed, emptySet(), staleList, today, confirmed = false)
        assertEquals(closed - "old", sentButStale)
        assertTrue(plan(staleList, now = at(8), state = PlannerState(closedOn = sentButStale)).on(today).none { it.commitmentId == "once" })

        // A fetched list that shows it closed keeps it quiet, so a stale list
        // written after it can't bring its nudges back.
        val fetched = listOf(routine)
        val caughtUp = NudgePlanner.liveClosed(sentButStale, emptySet(), fetched, today, confirmed = true)
        assertEquals(closed - "old", caughtUp)
        assertTrue(plan(staleList, now = at(8), state = PlannerState(closedOn = caughtUp)).on(today).none { it.commitmentId == "once" })

        // Still queued: a fetched list can't have seen the write yet.
        assertEquals(closed - "old", NudgePlanner.liveClosed(closed, setOf("once"), staleList, today, confirmed = true))

        // Fetched after the write and open again: the user reopened it.
        val reopenedState = NudgePlanner.liveClosed(caughtUp, emptySet(), staleList, today, confirmed = true)
        assertEquals(mapOf("daily" to today.toString()), reopenedState)
        val reopened = plan(listOf(item("once")), now = at(8), state = PlannerState(closedOn = reopenedState)).on(today)
        assertEquals(listOf("once"), reopened.map { it.commitmentId })
    }

    @Test
    fun `a reopened task is nudged again at once, a stale sync keeps it quiet`() {
        val items = listOf(item("once", dueAt = at(15)), item("daily", dueAt = at(18, 0, today.minusDays(1)), recurrence = "daily"))
        val closed = items.associate { it.id to today.toString() }
        fun nudged(entries: Map<String, String>): List<String> {
            val live = NudgePlanner.liveClosed(entries, emptySet(), items, today, confirmed = false)
            return plan(items, now = at(10), state = PlannerState(closedOn = live)).on(today).map { it.commitmentId }
        }
        assertEquals(emptyList<String>(), nudged(closed))
        assertEquals(listOf("once"), nudged(closed - "once"))
        assertEquals(listOf("daily"), nudged(closed - "daily"))
    }

    @Test
    fun `a timer's task stays open through edits and stops only once closed or gone from the list`() {
        fun open(vararg items: TaskItem) = NudgePlanner.isOpen("t", items.toList())

        assertTrue(open(item("t")))
        assertTrue(open(item("t", duration = 180, updated = at(9, 30))))
        assertTrue(open(item("t", recurrence = "daily", mustDo = true, updated = at(9, 45))))
        assertTrue(open(item("t", dueAt = at(18), recurrence = "daily", lead = 30, updated = at(9, 45))))
        assertFalse(open(item("t", status = "done")))
        assertFalse(open(item("t", status = "abandoned")))
        assertFalse(open(item("other")))
    }

    @Test
    fun `a task with a running timer gets no nudges`() {
        val nudges = plan(listOf(item("busy"), item("other")), now = at(8), state = PlannerState(timerCommitmentId = "busy"))
        assertTrue(nudges.none { it.commitmentId == "busy" })
    }

    @Test
    fun `nudges are planned for today and the next two days only`() {
        val days = plan(listOf(item("u")), now = at(8)).map { NudgePlanner.localDate(it.fireAtMillis, zone) }.distinct()
        assertEquals(listOf(today, today.plusDays(1), today.plusDays(2)), days)
    }

    // -- Must-do ladder ------------------------------------------------------------

    @Test
    fun `the must-do climbs the normal ladder and ends full screen`() {
        val must = item("must", mustDo = true)
        val nudges = plan(listOf(must, item("other")), now = at(8)).on(today).filter { it.commitmentId == "must" }
        assertEquals(listOf(at(9), at(11), at(17), at(20), at(21, 30)), nudges.map { it.fireAtMillis })
        assertTrue(nudges.all { it.kind == NudgeKind.LADDER })
        assertEquals(listOf(false, false, false, false, true), nudges.map { it.fullScreen })
    }

    @Test
    fun `the must-do doesn't use the daily budget`() {
        val must = item("must", mustDo = true)
        val others = (1..3).map { item("u$it") }
        val nudges = plan(listOf(must) + others, now = at(8)).on(today)
        assertEquals(3, nudges.count { it.kind == NudgeKind.TASK })
    }

    @Test
    fun `the ladder starts at the must-do's own time`() {
        val must = item("must", dueAt = at(13), created = at(8), mustDo = true)
        val nudges = plan(listOf(must), now = at(10)).on(today)
        assertEquals(listOf(at(13), at(15), at(17), at(20), at(21, 30)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `chill is quieter and unhinged louder`() {
        val must = item("must", mustDo = true)
        val chill = plan(listOf(must), now = at(8), settings = NudgeSettings(Intensity.CHILL)).on(today)
        val unhinged = plan(listOf(must), now = at(8), settings = NudgeSettings(Intensity.UNHINGED)).on(today)
        assertEquals(3, chill.size)
        assertTrue(chill.none { it.fullScreen })
        assertTrue(unhinged.size > 5)
        assertEquals(2, unhinged.count { it.fullScreen })
    }

    @Test
    fun `Later on the must-do skips the ladder steps before it`() {
        val must = item("must", mustDo = true)
        val state = PlannerState(deferred = mapOf("must" to Deferral(at(18), dueAtMillis = null)), firedKeys = setOf(NudgePlanner.ladderKey("must", at(9))))
        val nudges = plan(listOf(must), now = at(9, 5), state = state).on(today)
        assertEquals(listOf(at(18), at(20), at(21, 30)), nudges.map { it.fireAtMillis })
    }

    @Test
    fun `after two ignored days the must-do asks once whether to stop, then goes quiet`() {
        val must = item("must", mustDo = true)
        val asking = PlannerState(ladderAnchors = mapOf("must" to today.minusDays(2).toString()))
        val ask = plan(listOf(must), now = at(8), state = asking).on(today)
        assertEquals(listOf(NudgeKind.LADDER_STOP), ask.map { it.kind })

        val stopped = PlannerState(ladderAnchors = mapOf("must" to today.minusDays(3).toString()))
        val quiet = plan(listOf(must), now = at(8), state = stopped).on(today)
        assertEquals(listOf(NudgeKind.TASK), quiet.map { it.kind })
    }

    @Test
    fun `unanswered, the ladder runs today and tomorrow and asks the day after`() {
        val must = item("must", mustDo = true)
        val nudges = plan(listOf(must), now = at(8), state = PlannerState(ladderAnchors = mapOf("must" to today.toString())))
        assertTrue(nudges.on(today).all { it.kind == NudgeKind.LADDER })
        assertTrue(nudges.on(today.plusDays(1)).all { it.kind == NudgeKind.LADDER })
        assertEquals(listOf(NudgeKind.LADDER_STOP), nudges.on(today.plusDays(2)).map { it.kind })
    }

    @Test
    fun `a must-do starred for a later day starts its ladder on that day`() {
        val dueDay = today.plusDays(2)
        val must = item("must", dueAt = at(10, 0, dueDay), mustDo = true)
        val starredYesterday = PlannerState(ladderAnchors = mapOf("must" to today.minusDays(1).toString()))
        for (state in listOf(PlannerState(), starredYesterday)) {
            val nudges = plan(listOf(must), now = at(8), state = state)
            assertTrue(nudges.on(today).isEmpty() && nudges.on(today.plusDays(1)).isEmpty())
            val onDay = nudges.on(dueDay)
            assertEquals(listOf(at(10, 0, dueDay), at(12, 0, dueDay), at(17, 0, dueDay), at(20, 0, dueDay), at(21, 30, dueDay)), onDay.map { it.fireAtMillis })
            assertTrue(onDay.all { it.kind == NudgeKind.LADDER })
        }
    }

    @Test
    fun `a ladder anchor moved by an answer is kept, but never before the must-do's own day`() {
        val untimed = item("must", mustDo = true)
        assertEquals(today.plusDays(1), NudgePlanner.ladderAnchor(untimed, today.plusDays(1).toString(), today, zone))
        assertEquals(today.minusDays(2), NudgePlanner.ladderAnchor(untimed, today.minusDays(2).toString(), today, zone))
        assertEquals(today, NudgePlanner.ladderAnchor(untimed, null, today, zone))
        val later = item("must", dueAt = at(10, 0, today.plusDays(3)), mustDo = true)
        assertEquals(today.plusDays(3), NudgePlanner.ladderAnchor(later, today.toString(), today, zone))
    }

    @Test
    fun `a must-do moved from a later day to today escalates from today`() {
        val monday = today
        val tuesday = today.plusDays(1)
        val friday = today.plusDays(4)
        val starredForFriday = item("must", dueAt = at(10, 0, friday), mustDo = true)
        val kept = NudgePlanner.storedAnchors(listOf(starredForFriday), emptyMap(), monday)
        assertEquals(mapOf("must" to monday.toString()), kept)

        val keptTuesday = NudgePlanner.storedAnchors(listOf(starredForFriday), kept, tuesday)
        val movedToTuesday = item("must", dueAt = at(10, 0, tuesday), mustDo = true)
        val nudges = plan(listOf(movedToTuesday), now = at(8, 0, tuesday), state = PlannerState(ladderAnchors = keptTuesday))
        // Counted from its new day, not from Friday: ladder Tuesday and
        // Wednesday, then the stop question on Thursday.
        assertTrue(nudges.on(tuesday).isNotEmpty() && nudges.on(tuesday).all { it.kind == NudgeKind.LADDER })
        assertTrue(nudges.on(tuesday.plusDays(1)).all { it.kind == NudgeKind.LADDER })
        assertEquals(listOf(NudgeKind.LADDER_STOP), nudges.on(tuesday.plusDays(2)).map { it.kind })
    }

    @Test
    fun `a kept must-do gets only the quiet nudge, even after a later answer moves its anchor`() {
        val must = item("must", mustDo = true)
        val answeredAfterKeep = PlannerState(ladderAnchors = mapOf("must" to today.toString()), kept = setOf("must"))
        val nudges = plan(listOf(must), now = at(8), state = answeredAfterKeep)
        for (day in listOf(today, today.plusDays(1), today.plusDays(2))) {
            assertEquals(listOf(NudgeKind.TASK), nudges.on(day).map { it.kind })
        }
    }

    @Test
    fun `after Keep the stop question is never delivered again, even from an alarm a re-plan re-armed`() {
        // Found on the emulator: a re-plan just past the question's time moved it to the
        // next slot under the same key, then the first alarm fired and Keep was tapped.
        // The re-armed 14:00 copy still went off and asked "Should I stop?" again.
        val must = item("must", mustDo = true)
        val asking = PlannerState(ladderAnchors = mapOf("must" to today.minusDays(2).toString()))
        val rearmed = plan(listOf(must), now = at(9, 0) + 5_000L, state = asking).on(today).single()
        assertEquals(NudgeKind.LADDER_STOP, rearmed.kind)
        assertEquals(at(14), rearmed.fireAtMillis)

        val afterKeep = asking.copy(firedKeys = setOf(rearmed.key), kept = setOf("must"))
        val replanned = plan(listOf(must), now = at(9, 1), state = afterKeep)
        assertTrue(replanned.none { it.kind == NudgeKind.LADDER_STOP || it.kind == NudgeKind.LADDER })
        assertTrue(NudgePlanner.dropOnFire(rearmed.key, rearmed.kind.wire, "must", afterKeep.firedKeys, afterKeep.kept))
    }

    @Test
    fun `an alarm is dropped once its key was delivered, or when it is a kept must-do's ladder`() {
        val none = emptySet<String>()
        val stop = NudgePlanner.stopKey("must", today)
        assertTrue(NudgePlanner.dropOnFire(stop, NudgeKind.LADDER_STOP.wire, "must", setOf(stop), none))
        assertTrue(NudgePlanner.dropOnFire(stop, NudgeKind.LADDER_STOP.wire, "must", none, setOf("must")))
        assertTrue(NudgePlanner.dropOnFire("l", NudgeKind.LADDER.wire, "must", none, setOf("must")))
        // A kept must-do still gets its quiet nudge; an undelivered key on an un-kept task is shown.
        assertFalse(NudgePlanner.dropOnFire("t", NudgeKind.TASK.wire, "must", none, setOf("must")))
        assertFalse(NudgePlanner.dropOnFire(stop, NudgeKind.LADDER_STOP.wire, "must", none, none))
    }

    @Test
    fun `a Keep lasts only while the task is still the open must-do`() {
        val kept = mapOf("must" to today.toString(), "unstarred" to today.toString(), "done" to today.toString(), "gone" to today.toString())
        val items = listOf(item("must", mustDo = true), item("unstarred"), item("done", mustDo = true, status = "done"))
        assertEquals(mapOf("must" to today.toString()), NudgePlanner.liveKept(kept, items))
    }

    @Test
    fun `a late start still ends the ladder on the full-screen step`() {
        val steps = LadderSteps.times(Intensity.NORMAL, at(21), today, zone)
        assertEquals(listOf(at(21)), steps.map { it.atMillis })
        assertTrue(steps.single().fullScreen)
    }
}
