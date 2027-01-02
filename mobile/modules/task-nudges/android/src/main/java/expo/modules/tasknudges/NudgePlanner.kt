package expo.modules.tasknudges

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * Decides every task nudge for today and the next few days (ADR-0044).
 *
 * Pure: the caller passes the commitments, the instant, the time zone, the
 * settings and the device-side memory, so the same inputs always give the
 * same plan and the JVM tests pin it exactly. Re-planning is always safe:
 * the plan is recomputed from scratch and [NudgeScheduler] reconciles alarms.
 *
 * Rules, per open task and local day:
 *
 *  - A task with its own time on that day (or a daily/weekly routine, whose
 *    missed occurrences are projected onto each day) gets one nudge at that
 *    time, minus its lead.
 *  - A task with no time is planned for today, every day it stays open, and
 *    gets one nudge at a slot (Morning / After lunch / Evening). So does a
 *    timed task carried over from an earlier day, and a task saved with a
 *    time that had already passed. Slot nudges share a small daily budget
 *    and spread over the slots instead of arriving together.
 *  - A task's own nudge, or a Later, missed today (the phone was off) is still planned, at
 *    its past time so it goes off at once, for [NudgeConstants.CATCH_UP_MINUTES].
 *  - Later moves the nudge it answers to the chosen instant; a routine's next
 *    nudge after that instant stays.
 *  - The one starred must-do climbs the escalation ladder instead, louder
 *    per step and per intensity. After [NudgeConstants.LADDER_IGNORED_DAYS_BEFORE_ASK]
 *    days without an answer it asks once whether to stop; after that it
 *    gets the same one quiet nudge as any task.
 *  - Nothing for an alarm: it rings instead, star or not (ADR-0050).
 *  - Nothing for a task whose timer is running, or that was closed from a
 *    notification (a routine only for that day).
 */
object NudgePlanner {

    private const val MS_PER_MINUTE = 60_000L
    private const val TASK_KEY_PREFIX = "task:"

    /**
     * Keys identify a nudge across re-plans, so one that fired is never
     * repeated. A nudge at a chosen time carries that instant, so moving the
     * task gives a new nudge; a slot nudge is one per day.
     */
    fun taskKey(id: String, day: LocalDate) = "$TASK_KEY_PREFIX$id:$day"
    fun timeKey(id: String, atMillis: Long) = "time:$id:$atMillis"
    fun laterKey(id: String, atMillis: Long) = "later:$id:$atMillis"
    fun ladderKey(id: String, atMillis: Long) = "ladder:$id:$atMillis"
    fun stopKey(id: String, day: LocalDate) = "stop:$id:$day"

    /**
     * Every nudge still to come, soonest first.
     *
     * Args:
     *   items: the user's commitments (any status; only open ones count, and
     *     a day task never nudges: no slot, carry-over, Later or ladder).
     *   nowMillis: the current instant.
     *   zone: the device's time zone; days and slots are local.
     *   settings: intensity and daily budget.
     *   state: what the device remembers (fired, deferred, closed, ladder, timer).
     *   is24Hour: the phone's 12/24-hour clock setting, for the times in the text.
     *
     * Returns:
     *   Nudges that haven't fired yet: those after [nowMillis], and a task's
     *   own nudge or Later just missed.
     */
    fun plan(
        items: List<TaskItem>,
        nowMillis: Long,
        zone: ZoneId,
        settings: NudgeSettings,
        state: PlannerState,
        is24Hour: Boolean,
    ): List<PlannedNudge> {
        val today = localDate(nowMillis, zone)
        val open = items.filter { it.isOpen && !it.isDayTask && !it.isAlarm && it.id != state.timerCommitmentId }
        val mustDo = open.filter { it.mustDo }.maxByOrNull { it.updatedAtMillis ?: 0L }
        val ctx = Context(nowMillis, zone, today, settings, state, mustDo, is24Hour)
        return (0 until NudgeConstants.HORIZON_DAYS)
            .flatMap { offset -> planDay(open, today.plusDays(offset.toLong()), ctx) }
            .filter { it.fireAtMillis > nowMillis || caughtUp(it, nowMillis) }
            .filter { it.key !in state.firedKeys }
            .sortedWith(compareBy<PlannedNudge>({ it.fireAtMillis }, { it.key }))
    }

    /** Whether a past nudge is still shown late: one at a time the user chose, and not too long ago. */
    private fun caughtUp(nudge: PlannedNudge, now: Long): Boolean {
        val at = nudge.fireAtMillis
        val chosen = nudge.key == timeKey(nudge.commitmentId, at) || nudge.key == laterKey(nudge.commitmentId, at)
        return chosen && now - at <= NudgeConstants.CATCH_UP_MINUTES * MS_PER_MINUTE
    }

    private data class Context(
        val now: Long,
        val zone: ZoneId,
        val today: LocalDate,
        val settings: NudgeSettings,
        val state: PlannerState,
        val mustDo: TaskItem?,
        val is24Hour: Boolean,
    )

    /**
     * When a task comes up on a day: [atMillis] is its own time (null when the
     * app picks a slot); [availableFrom] is the earliest a slot may be.
     */
    internal data class Occurrence(val atMillis: Long?, val availableFrom: Long, val priority: Int)

    // Slot nudges go out in this order when the budget is short.
    private const val PRIORITY_MISSED_TIME = 0
    private const val PRIORITY_CARRIED = 1
    private const val PRIORITY_UNTIMED = 2

    private data class PoolEntry(val item: TaskItem, val occurrence: Occurrence)

    private fun planDay(open: List<TaskItem>, day: LocalDate, ctx: Context): List<PlannedNudge> {
        val out = mutableListOf<PlannedNudge>()
        val pool = mutableListOf<PoolEntry>()
        for (item in open) {
            if (closedOn(item, day, ctx.state)) continue
            val deferredAt = deferredOn(item, day, ctx)
            val occ = occurrence(item, day, ctx.zone)
            if (occ == null) {
                if (deferredAt != null) out += laterNudge(item, deferredAt, ctx)
                continue
            }
            if (item == ctx.mustDo) {
                val ladder = ladderNudges(item, occ, day, ctx)
                if (ladder != null) {
                    out += ladder
                    continue
                }
            }
            if (deferredAt != null) {
                out += laterNudge(item, deferredAt, ctx)
                if (!item.isRecurring || (occ.atMillis ?: Long.MAX_VALUE) <= deferredAt) continue
            }
            val slotFired = taskKey(item.id, day) in ctx.state.firedKeys
            val at = occ.atMillis
            when {
                at != null && at > ctx.now -> out += ownNudge(item, at, ctx)
                slotFired && (at == null || savedAfter(item, at)) -> Unit
                at == null ->
                    pool += PoolEntry(item, occ.copy(availableFrom = maxOf(occ.availableFrom, deferredAt ?: 0L)))
                nudgedAt(item.id, at, day, ctx.state) -> Unit
                savedAfter(item, at) ->
                    pool += PoolEntry(item, occ.copy(atMillis = null, availableFrom = at, priority = PRIORITY_MISSED_TIME))
                else -> out += ownNudge(item, at, ctx)
            }
        }
        val budget = ctx.settings.dailyBudget - slotNudgesFired(day, ctx.state)
        out += assignSlots(pool, budget, day, ctx, out.map { it.fireAtMillis })
        return out
    }

    /** Slot nudges already sent on [day], whatever became of their tasks since. */
    private fun slotNudgesFired(day: LocalDate, state: PlannerState): Int =
        state.firedKeys.count { it.startsWith(TASK_KEY_PREFIX) && it.endsWith(":$day") }

    /**
     * When [item] comes up on [day], or null when it doesn't.
     */
    internal fun occurrence(item: TaskItem, day: LocalDate, zone: ZoneId): Occurrence? {
        val dayStart = day.atStartOfDay(zone).toInstant().toEpochMilli()
        val created = item.createdAtMillis ?: dayStart
        val availableFrom = maxOf(dayStart, created + NudgeConstants.FRESH_TASK_GRACE_MINUTES * MS_PER_MINUTE)
        val lead = leadMillis(item)
        val due = item.dueAtMillis
        if (due == null) {
            val age = ChronoUnit.DAYS.between(localDate(created, zone), day)
            if (age < 0) return null
            if (!item.isRecurring && age > NudgeConstants.PARK_AFTER_DAYS) return null
            return Occurrence(null, availableFrom, PRIORITY_UNTIMED)
        }
        val dueDay = localDate(due, zone)
        if (item.isRecurring) {
            if (dueDay.isAfter(day)) return null
            if (item.recurrence == "weekly" && dueDay.dayOfWeek != day.dayOfWeek) return null
            return Occurrence(sameClockOn(due, day, zone) - lead, availableFrom, PRIORITY_MISSED_TIME)
        }
        val overdueDays = ChronoUnit.DAYS.between(dueDay, day)
        return when {
            overdueDays == 0L -> Occurrence(due - lead, availableFrom, PRIORITY_MISSED_TIME)
            overdueDays in 1..NudgeConstants.CARRY_OVER_DAYS -> Occurrence(null, dayStart, PRIORITY_CARRIED)
            else -> null
        }
    }

    /** How long before its time a task's nudge fires. */
    private fun leadMillis(item: TaskItem): Long = maxOf(0, item.leadMinutes) * MS_PER_MINUTE

    /** Was the task saved after (or just before) [atMillis], so its time was already gone? */
    private fun savedAfter(item: TaskItem, atMillis: Long): Boolean {
        val saved = maxOf(item.createdAtMillis ?: 0L, item.updatedAtMillis ?: 0L)
        return saved >= atMillis - MS_PER_MINUTE
    }

    /**
     * The closed-from-a-notification entries still needed on [today]: recent
     * ones, until a [confirmed] list (fetched after the queued writes were
     * sent) shows a one-off open again with no write for it still queued in
     * [pendingIds], meaning the user reopened it. A list that isn't
     * [confirmed] may predate the write, so it never drops an entry; a
     * routine stays open when done, so its entry lasts the day.
     */
    fun liveClosed(
        closed: Map<String, String>,
        pendingIds: Set<String>,
        items: List<TaskItem>,
        today: LocalDate,
        confirmed: Boolean,
    ): Map<String, String> {
        val reopened = if (confirmed) items.filter { it.isOpen && !it.isRecurring }.map { it.id }.toSet() else emptySet()
        val oldest = today.minusDays(2)
        return closed.filter { (id, day) ->
            (id in pendingIds || id !in reopened) &&
                runCatching { !LocalDate.parse(day).isBefore(oldest) }.getOrDefault(false)
        }
    }

    /**
     * Whether the task a timer runs for is still open in [items]: not done,
     * dropped or deleted. A routine stays open when done, so the app stops
     * its timer itself when the user closes it there.
     */
    fun isOpen(commitmentId: String, items: List<TaskItem>): Boolean =
        items.any { it.id == commitmentId && it.isOpen }

    /**
     * The instant that stands for the day a session last ran, at [ranMillis],
     * when it is ended or answered at [nowMillis] (ADR-0054): now if that is
     * still the same day, else the end of that day. What the task had planned
     * by then is settled; what came up on a later day is not.
     */
    fun settledAt(ranMillis: Long, nowMillis: Long, zone: ZoneId): Long {
        val ranOn = localDate(ranMillis, zone)
        if (ranOn == localDate(nowMillis, zone)) return nowMillis
        return ranOn.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1
    }

    /** When a Yes at [nowMillis] closes [item]: a routine on the day its session last ran, any other task now. */
    fun answeredAt(item: TaskItem?, ranMillis: Long, nowMillis: Long, zone: ZoneId): Long =
        if (item?.isRecurring == true) settledAt(ranMillis, nowMillis, zone) else nowMillis

    /** The key of [item]'s own-time nudge on the day of [settledAtMillis], if its time had come by then. */
    fun spentKey(item: TaskItem, settledAtMillis: Long, zone: ZoneId): String? =
        occurrence(item, localDate(settledAtMillis, zone), zone)?.atMillis
            ?.takeIf { it <= settledAtMillis }
            ?.let { timeKey(item.id, it) }

    /**
     * The local day whose occurrence a Done or Drop at [nowMillis] closes: today,
     * except for a routine whose occurrence today is still ahead, where the
     * Done answers the one before (last night's, just after midnight). One the
     * server already lists for today is itself what the Done closes.
     */
    fun closedDay(item: TaskItem?, nowMillis: Long, zone: ZoneId): LocalDate {
        val today = localDate(nowMillis, zone)
        if (item == null || !item.isRecurring) return today
        val due = item.dueAtMillis
        val next = when {
            due == null -> slots(today, zone).first()
            localDate(due, zone).isBefore(today) -> occurrence(item, today, zone)?.atMillis
            else -> null
        }
        return if (next != null && next > nowMillis) today.minusDays(1) else today
    }

    /**
     * The due time of the occurrence a Done given for [day] finished, sent so
     * the server applies that Done once (ADR-0052). For a routine last seen on
     * an earlier day it is that day's own time, not the old one. Null when the
     * task has no time.
     */
    fun finishedOccurrence(item: TaskItem?, day: LocalDate, zone: ZoneId): Long? {
        val due = item?.dueAtMillis ?: return null
        val dueDay = localDate(due, zone)
        val comesUp = item.recurrence == "daily" || (item.recurrence == "weekly" && dueDay.dayOfWeek == day.dayOfWeek)
        return if (comesUp && day.isAfter(dueDay)) sameClockOn(due, day, zone) else due
    }

    /**
     * The local day a task closed in the app with [outcome] stays quiet for, or
     * null when the server's list shows it closed. Only a done routine with no
     * time needs one: it stays open, with no due time to move on.
     */
    fun closedInAppDay(item: TaskItem?, outcome: String, nowMillis: Long, zone: ZoneId): LocalDate? =
        localDate(nowMillis, zone).takeIf {
            outcome == "done" && item != null && item.isRecurring && item.dueAtMillis == null
        }

    /**
     * Whether a nudge already showing no longer holds once the stored task
     * [before] is replaced by [after] (null when it is gone from the list):
     * the task is closed, is an alarm now, or its time was changed. A routine rolled forward to
     * the very occurrence the nudge is about keeps it.
     *
     * Args:
     *   shownAtMillis: when the nudge went off.
     */
    fun nudgeOutdated(before: TaskItem, after: TaskItem?, shownAtMillis: Long, zone: ZoneId): Boolean {
        if (after == null || !after.isOpen || after.isAlarm) return true
        if (after.dueAtMillis == before.dueAtMillis) return false
        val day = localDate(shownAtMillis, zone)
        val was = occurrence(before, day, zone) ?: return true
        val current = occurrence(after, day, zone) ?: return true
        return was.atMillis != current.atMillis
    }

    /** Whether a task's own time [at] on [day] was already announced: by its nudge, or as the must-do. */
    private fun nudgedAt(id: String, at: Long, day: LocalDate, state: PlannerState): Boolean =
        listOf(timeKey(id, at), ladderKey(id, at), stopKey(id, day)).any { it in state.firedKeys }

    private fun closedOn(item: TaskItem, day: LocalDate, state: PlannerState): Boolean {
        val closedDay = state.closedOn[item.id] ?: return false
        return !item.isRecurring || closedDay == day.toString()
    }

    /** Where Later moved [item]'s nudge on [day]; null once the task's time was changed after that answer. */
    private fun deferredOn(item: TaskItem, day: LocalDate, ctx: Context): Long? =
        ctx.state.deferred[item.id]
            ?.takeIf { it.dueAtMillis == item.dueAtMillis }
            ?.atMillis
            ?.takeIf { localDate(it, ctx.zone) == day }

    private fun taskNudge(item: TaskItem, key: String, at: Long, body: String, atChosenTime: Boolean = false) = PlannedNudge(
        key = key,
        commitmentId = item.id,
        fireAtMillis = at,
        kind = NudgeKind.TASK,
        step = 0,
        title = NudgeCopy.title(item),
        body = body,
        fullScreen = false,
        atChosenTime = atChosenTime,
    )

    /** The nudge at a task's own time, [at]. */
    private fun ownNudge(item: TaskItem, at: Long, ctx: Context): PlannedNudge {
        val start = at + leadMillis(item)
        val body = NudgeCopy.chosenTime(item, start, ctx.zone, ctx.is24Hour, late = start <= ctx.now)
        return taskNudge(item, timeKey(item.id, at), at, body, atChosenTime = true)
    }

    private fun laterNudge(item: TaskItem, at: Long, ctx: Context): PlannedNudge {
        val body = NudgeCopy.later(at, ctx.zone, ctx.is24Hour, late = at <= ctx.now)
        return taskNudge(item, laterKey(item.id, at), at, body, atChosenTime = true)
    }

    /**
     * Whether an alarm that went off [lateMillis] after its time should be
     * dropped instead of shown: only must-do ladder steps, and only when
     * stale (see [NudgeConstants.STALE_LADDER_STEP_MINUTES]). A task's own
     * nudge, or the stop-asking question, is still worth showing late.
     */
    fun skipLate(kind: String, lateMillis: Long?): Boolean =
        kind == NudgeKind.LADDER.wire &&
            (lateMillis ?: 0L) > NudgeConstants.STALE_LADDER_STEP_MINUTES * MS_PER_MINUTE

    /**
     * Whether an alarm that went off no longer belongs and should be dropped
     * unseen. A key is delivered once: if it already fired, a re-plan re-armed
     * it while it was being delivered (found on the emulator after a clock
     * change). A kept must-do's ladder steps and stop question are over even
     * if an alarm for them is still pending.
     *
     * Args:
     *   key: the nudge's key, as the alarm carries it.
     *   kind: its [NudgeKind] wire value.
     *   commitmentId: the task it is about.
     *   firedKeys: keys that have already been delivered.
     *   kept: must-dos the user answered Keep for.
     *
     * Returns: true to drop the alarm without posting anything.
     */
    fun dropOnFire(key: String, kind: String, commitmentId: String, firedKeys: Set<String>, kept: Set<String>): Boolean =
        key in firedKeys ||
            (commitmentId in kept && (kind == NudgeKind.LADDER.wire || kind == NudgeKind.LADDER_STOP.wire))

    /** The day's slot instants (Morning, After lunch, Evening). */
    internal fun slots(day: LocalDate, zone: ZoneId): List<Long> =
        listOf(NudgeConstants.MORNING_MINUTES, NudgeConstants.AFTER_LUNCH_MINUTES, NudgeConstants.EVENING_MINUTES)
            .map { localInstant(day, it, zone) }

    /**
     * Give pooled tasks a slot each, most urgent first, up to [budget]: each
     * takes the least-used slot still ahead of it, so three untimed tasks
     * arrive morning, after lunch and evening rather than all at 9. A nudge
     * already planned near a slot ([taken], e.g. a task set for 9:00) counts
     * as that slot's use, so an untimed task doesn't land on the same minute.
     */
    private fun assignSlots(
        pool: List<PoolEntry>,
        budget: Int,
        day: LocalDate,
        ctx: Context,
        taken: List<Long>,
    ): List<PlannedNudge> {
        if (budget <= 0 || pool.isEmpty()) return emptyList()
        val slots = slots(day, ctx.zone)
        val near = NudgeConstants.SLOT_CLASH_MINUTES * MS_PER_MINUTE
        val load = IntArray(slots.size) { i -> taken.count { kotlin.math.abs(it - slots[i]) < near } }
        val ordered = pool.sortedWith(
            compareBy<PoolEntry> { it.occurrence.priority }
                .thenByDescending { it.item.createdAtMillis ?: 0L }
                .thenBy { it.item.id },
        )
        val out = mutableListOf<PlannedNudge>()
        for (entry in ordered) {
            if (out.size >= budget) break
            val from = maxOf(ctx.now, entry.occurrence.availableFrom)
            val pick = slots.indices.filter { slots[it] > from }.minWithOrNull(compareBy({ load[it] }, { it })) ?: continue
            load[pick] += 1
            val body = NudgeCopy.slot(entry.item, day.toEpochDay().toInt())
            out += taskNudge(entry.item, taskKey(entry.item.id, day), slots[pick], body)
        }
        return out
    }

    // -- Must-do ladder -----------------------------------------------------------

    /**
     * The anchors to keep: each open must-do's [stored] anchor, else [today]
     * on first sight. Its due day is applied only at plan time
     * ([ladderAnchor]), so moving the must-do earlier escalates on its new day.
     */
    fun storedAnchors(items: List<TaskItem>, stored: Map<String, String>, today: LocalDate): Map<String, String> =
        items.filter { it.isOpen && it.mustDo }.associate { it.id to (stored[it.id] ?: today.toString()) }

    /** The Keep markers still meaningful: only for tasks that are still the open must-do. */
    fun liveKept(kept: Map<String, String>, items: List<TaskItem>): Map<String, String> {
        val mustDos = items.filter { it.isOpen && it.mustDo }.map { it.id }.toSet()
        return kept.filterKeys { it in mustDos }
    }

    /**
     * The must-do's ladder anchor: the [stored] one (else [today]), but never
     * before its own day, so a must-do starred for a later day starts its
     * ladder on that day.
     */
    fun ladderAnchor(item: TaskItem, stored: String?, today: LocalDate, zone: ZoneId): LocalDate {
        val anchor = stored?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: today
        val dueDay = item.dueAtMillis?.let { localDate(it, zone) } ?: return anchor
        return if (dueDay.isAfter(anchor)) dueDay else anchor
    }

    /**
     * Days in a row the must-do went unanswered before [day], counting from
     * its ladder anchor (its first day as a must-do, or the day after the
     * user last answered one of its nudges).
     */
    internal fun ignoredDaysBefore(anchor: LocalDate, day: LocalDate): Long =
        maxOf(0L, ChronoUnit.DAYS.between(anchor, day))

    /**
     * The must-do's nudges on [day], or null when it should be nudged like
     * any other task: the ladder is over, its own time is too late for any
     * step, or the day's stop question was asked and the task then moved to
     * a later time.
     */
    private fun ladderNudges(item: TaskItem, occ: Occurrence, day: LocalDate, ctx: Context): List<PlannedNudge>? {
        if (item.id in ctx.state.kept) return null
        val anchor = ladderAnchor(item, ctx.state.ladderAnchors[item.id], ctx.today, ctx.zone)
        val ignored = ignoredDaysBefore(anchor, day)
        if (ignored > NudgeConstants.LADDER_IGNORED_DAYS_BEFORE_ASK) return null
        val base = ladderBase(occ, day, ctx.zone) ?: return emptyList()
        if (ignored == NudgeConstants.LADDER_IGNORED_DAYS_BEFORE_ASK.toLong()) {
            if (stopKey(item.id, day) in ctx.state.firedKeys && (occ.atMillis ?: 0L) > ctx.now) return null
            return listOfNotNull(stopNudge(item, occ, base, day, ctx))
        }
        val steps = LadderSteps.times(ctx.settings.intensity, base, day, ctx.zone)
        if (steps.isEmpty()) return null
        val out = mutableListOf<PlannedNudge>()
        val deferredAt = deferredOn(item, day, ctx)
        if (deferredAt != null) out += laterNudge(item, deferredAt, ctx)
        steps.forEachIndexed { index, step ->
            if (deferredAt != null && step.atMillis <= deferredAt) return@forEachIndexed
            out += PlannedNudge(
                key = ladderKey(item.id, step.atMillis),
                commitmentId = item.id,
                fireAtMillis = step.atMillis,
                kind = NudgeKind.LADDER,
                step = index,
                title = NudgeCopy.ladderTitle(item),
                body = NudgeCopy.ladder(item, ctx.settings.intensity, index, steps.size, day.toEpochDay().toInt()),
                fullScreen = step.fullScreen,
                atChosenTime = step.atMillis == occ.atMillis,
            )
        }
        return out
    }

    /** Where the must-do's ladder starts on [day]: its own time, else the first slot it's available for. */
    private fun ladderBase(occ: Occurrence, day: LocalDate, zone: ZoneId): Long? {
        occ.atMillis?.let { return it }
        val slot = slots(day, zone).firstOrNull { it >= occ.availableFrom }
        if (slot != null) return slot
        val last = localInstant(day, NudgeConstants.LADDER_LAST_MINUTES, zone)
        return occ.availableFrom.takeIf { it < last }
    }

    private fun stopNudge(item: TaskItem, occ: Occurrence, base: Long, day: LocalDate, ctx: Context): PlannedNudge? {
        val at = if (base > ctx.now) base else slots(day, ctx.zone).firstOrNull { it > ctx.now } ?: return null
        return PlannedNudge(
            key = stopKey(item.id, day),
            commitmentId = item.id,
            fireAtMillis = at,
            kind = NudgeKind.LADDER_STOP,
            step = 0,
            title = NudgeCopy.stopTitle(),
            body = NudgeCopy.stopBody(item),
            fullScreen = false,
            atChosenTime = at == occ.atMillis,
        )
    }

    // -- Time helpers ---------------------------------------------------------------

    fun localDate(millis: Long, zone: ZoneId): LocalDate = Instant.ofEpochMilli(millis).atZone(zone).toLocalDate()

    /** The instant [minutes] after local midnight on [day]. */
    fun localInstant(day: LocalDate, minutes: Int, zone: ZoneId): Long =
        day.atTime(LocalTime.of(minutes / 60, minutes % 60)).atZone(zone).toInstant().toEpochMilli()

    /** [millis]'s local clock time, on [day]. */
    private fun sameClockOn(millis: Long, day: LocalDate, zone: ZoneId): Long {
        val time = Instant.ofEpochMilli(millis).atZone(zone).toLocalTime()
        return day.atTime(time).atZone(zone).toInstant().toEpochMilli()
    }
}

/**
 * The must-do ladder's step times per intensity (ADR-0044). Pure.
 *
 * A step is either relative to the ladder's start ("2 hours after") or a
 * fixed local time ("5 PM"). Steps before the start, after
 * [NudgeConstants.LADDER_LAST_MINUTES], or too close to the previous step are
 * dropped; a full-screen step that lands too close replaces the step before
 * it, and nothing follows the last full-screen step, so the day ends on it.
 */
object LadderSteps {

    data class Step(val atMillis: Long, val fullScreen: Boolean)

    private data class Def(val fromStart: Boolean, val minutes: Int, val fullScreen: Boolean = false)

    private val CHILL = listOf(Def(true, 0), Def(false, 18 * 60), Def(false, 20 * 60 + 30))
    private val NORMAL = listOf(
        Def(true, 0),
        Def(true, 120),
        Def(false, 17 * 60),
        Def(false, 20 * 60),
        Def(false, 21 * 60 + 30, fullScreen = true),
    )
    private val UNHINGED = listOf(
        Def(true, 0),
        Def(true, 60),
        Def(true, 120),
        Def(false, 15 * 60),
        Def(false, 17 * 60),
        Def(false, 19 * 60),
        Def(false, 20 * 60 + 30, fullScreen = true),
        Def(false, 22 * 60, fullScreen = true),
    )

    /** Fewest minutes between two steps. */
    private fun minGapMinutes(intensity: Intensity) = when (intensity) {
        Intensity.CHILL -> 120
        Intensity.NORMAL -> 60
        Intensity.UNHINGED -> 30
    }

    private fun defs(intensity: Intensity) = when (intensity) {
        Intensity.CHILL -> CHILL
        Intensity.NORMAL -> NORMAL
        Intensity.UNHINGED -> UNHINGED
    }

    /**
     * The ladder's steps on [day] for a ladder starting at [startMillis].
     */
    fun times(intensity: Intensity, startMillis: Long, day: LocalDate, zone: ZoneId): List<Step> {
        val last = NudgePlanner.localInstant(day, NudgeConstants.LADDER_LAST_MINUTES, zone)
        val gap = minGapMinutes(intensity) * 60_000L
        val candidates = defs(intensity)
            .map { def ->
                val at = if (def.fromStart) startMillis + def.minutes * 60_000L else NudgePlanner.localInstant(day, def.minutes, zone)
                Step(at, def.fullScreen)
            }
            .filter { it.atMillis in startMillis..last }
            .sortedBy { it.atMillis }
        val kept = mutableListOf<Step>()
        for (step in candidates) {
            val previous = kept.lastOrNull()
            when {
                previous == null || step.atMillis - previous.atMillis >= gap -> kept += step
                step.fullScreen && kept.size == 1 -> kept[0] = previous.copy(fullScreen = true)
                step.fullScreen -> kept[kept.size - 1] = step
            }
        }
        // The full-screen step is the last call: nothing after it.
        val lastLoud = kept.indexOfLast { it.fullScreen }
        return if (lastLoud >= 0) kept.subList(0, lastLoud + 1).toList() else kept
    }
}
