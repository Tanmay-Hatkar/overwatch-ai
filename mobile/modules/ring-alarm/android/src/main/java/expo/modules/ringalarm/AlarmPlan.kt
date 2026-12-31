package expo.modules.ringalarm

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** An alarm the user asked for (ADR-0050): an open commitment of kind "alarm". */
data class AlarmItem(
    val id: String,
    val text: String,
    val dueAtMillis: Long,
    val recurrence: String,
) {
    /** Days between rings, or null when the server alone decides the next one. */
    val repeatDays: Long? get() = when (recurrence) {
        "daily" -> 1L
        "weekly" -> 7L
        else -> null
    }
}

/**
 * What the phone remembers about one alarm.
 *
 * [dueAtMillis] is the alarm's time when this was written: a different one
 * from the server means it was moved, and the rest no longer holds.
 * [setAtMillis] is when the phone rings next; null once a one-off has rung.
 * One in the past is a ring still owed (the phone was off).
 */
data class AlarmMemory(val dueAtMillis: Long, val setAtMillis: Long?, val snoozed: Boolean = false)

/**
 * When an alarm rings (ADR-0050). Pure: the caller passes the instant and the
 * zone, so the rules run and are tested on a plain JVM.
 */
object AlarmPlan {

    const val SNOOZE_MINUTES = 10L

    /** An unanswered alarm goes quiet after this long, and an owed one this late isn't rung. */
    const val GIVE_UP_MINUTES = 10L

    private const val MS_PER_MINUTE = 60_000L
    private const val GIVE_UP_SLACK_MS = 500L

    /**
     * The first time [item] rings after [now], or null when it never does.
     *
     * A daily or weekly alarm keeps its time on the phone's clock and doesn't
     * wait for the server: it rings the next day even if yesterday's was
     * never answered, or the phone has been offline since.
     */
    fun nextRing(item: AlarmItem, now: Long, zone: ZoneId): Long? {
        if (item.dueAtMillis > now) return item.dueAtMillis
        val step = item.repeatDays ?: return null
        val due = Instant.ofEpochMilli(item.dueAtMillis).atZone(zone)
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val steps = ChronoUnit.DAYS.between(due.toLocalDate(), today) / step
        fun ringOn(day: LocalDate) = day.atTime(due.toLocalTime()).atZone(zone).toInstant().toEpochMilli()
        val day = due.toLocalDate().plusDays(steps * step)
        return ringOn(day).takeIf { it > now } ?: ringOn(day.plusDays(step))
    }

    /**
     * The memory of [item] after a fresh list from the server: a snooze, a
     * ring still owed, and a one-off that already rang are kept, unless the
     * alarm was moved since; otherwise it is set for its next ring. A new or
     * moved alarm whose time passed on its way here is a ring still owed,
     * unless [rungFor], its time the last ring was for, is that same time: it
     * was stopped and reopened, or the server only now caught up.
     */
    fun remember(item: AlarmItem, before: AlarmMemory?, rungFor: Long?, now: Long, zone: ZoneId): AlarmMemory {
        if (before != null && before.dueAtMillis == item.dueAtMillis) {
            val setAt = before.setAtMillis
            val isOver = setAt == null && item.repeatDays == null
            if (before.snoozed || isOver || (setAt != null && setAt <= now)) return before
        } else if (item.dueAtMillis <= now && !givesUp(item.dueAtMillis, now) && rungFor != item.dueAtMillis) {
            return AlarmMemory(item.dueAtMillis, item.dueAtMillis)
        }
        return AlarmMemory(item.dueAtMillis, nextRing(item, now, zone))
    }

    /**
     * [rung] (per alarm id, its time the last ring was for) once [item]'s ring
     * set for [atMillis] went off at [now].
     */
    fun withRing(rung: Map<String, Long>, item: AlarmItem, atMillis: Long, now: Long, zone: ZoneId): Map<String, Long> =
        recentRings(rung + (item.id to occurrence(item, atMillis, zone)), now)

    /** The part of [rung] that [remember] still needs: a time that old is never owed. */
    fun recentRings(rung: Map<String, Long>, now: Long): Map<String, Long> = rung.filterValues { !givesUp(it, now) }

    /** The memory of [item] once its ring went off at [now]. */
    fun afterRing(item: AlarmItem, now: Long, zone: ZoneId): AlarmMemory =
        AlarmMemory(item.dueAtMillis, nextRing(item, now, zone))

    /** The memory of [item] snoozed at [now]. */
    fun snoozed(item: AlarmItem, now: Long): AlarmMemory =
        AlarmMemory(item.dueAtMillis, now + SNOOZE_MINUTES * MS_PER_MINUTE, snoozed = true)

    /**
     * The alarm's own time that a ring going off at [ringMillis] was for, sent
     * with its Stop so the server counts that Stop once (ADR-0052). A snoozed
     * ring is for the time before it, also past midnight.
     */
    fun occurrence(item: AlarmItem, ringMillis: Long, zone: ZoneId): Long {
        val step = item.repeatDays ?: return item.dueAtMillis
        if (ringMillis <= item.dueAtMillis) return item.dueAtMillis
        val due = Instant.ofEpochMilli(item.dueAtMillis).atZone(zone)
        val next = Instant.ofEpochMilli(nextRing(item, ringMillis, zone)!!).atZone(zone).toLocalDate()
        return next.minusDays(step).atTime(due.toLocalTime()).atZone(zone).toInstant().toEpochMilli()
    }

    /** Whether a ring due (or started) at [sinceMillis] is too old to go on with. */
    fun givesUp(sinceMillis: Long, now: Long): Boolean = now - sinceMillis >= GIVE_UP_MINUTES * MS_PER_MINUTE

    /** How long from [now] until the oldest of [ringing] (at least one) has to go quiet. */
    fun giveUpDelay(ringing: List<RingingAlarm>, now: Long): Long =
        maxOf(0L, ringing.minOf { it.sinceMillis } + GIVE_UP_MINUTES * MS_PER_MINUTE - now) + GIVE_UP_SLACK_MS
}
