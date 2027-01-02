package expo.modules.tasknudges

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * What nudges say (ADR-0044). Pure.
 *
 * Research behind it: the user's own words land best ("You said..."), the
 * wording should stay fresh while the mechanism stays the same, and only the
 * one starred must-do escalates. So ordinary tasks get one calm line, and
 * the must-do ladder gets louder per step and per intensity. Variants rotate
 * by day so the same step doesn't read the same every day. No streaks, no
 * scores, no shame.
 */
object NudgeCopy {

    /** "Write report" or "Write report · 2 hr" when a length is known. */
    fun title(item: TaskItem): String {
        val minutes = item.durationMinutes ?: return item.text
        return "${item.text} · ${duration(minutes)}"
    }

    /** "45 min", "2 hr", "1 hr 30 min". */
    fun duration(minutes: Int): String {
        val h = minutes / 60
        val m = minutes % 60
        return when {
            h == 0 -> "$m min"
            m == 0 -> "$h hr"
            else -> "$h hr $m min"
        }
    }

    /** A clock time as the phone shows it: "9:05 PM", or "21:05" when it is set to a 24-hour clock. */
    fun clock(atMillis: Long, zone: ZoneId, is24Hour: Boolean, locale: Locale = Locale.getDefault()): String =
        DateTimeFormatter.ofPattern(if (is24Hour) "HH:mm" else "h:mm a", locale)
            .format(Instant.ofEpochMilli(atMillis).atZone(zone))

    /** "9:05 PM – 9:20 PM", or just "9:05 PM" when no length is known. */
    fun timeRange(startMillis: Long, minutes: Int?, zone: ZoneId, is24Hour: Boolean): String {
        val start = clock(startMillis, zone, is24Hour)
        return if (minutes == null) start else "$start – ${clock(startMillis + minutes * 60_000L, zone, is24Hour)}"
    }

    /**
     * Body of a task's one nudge at the time the user chose: its current time
     * range, worked out from the task itself. The saved reminder phrase is
     * never used here. It is a sentence written once for the time the task
     * had then ("You said you'd study at 9:15"), and nothing on the phone can
     * tell whether the task has moved since. [late] when that start has
     * already passed (a nudge missed while the phone was off).
     */
    fun chosenTime(item: TaskItem, startMillis: Long, zone: ZoneId, is24Hour: Boolean, late: Boolean = false): String {
        val ask = when {
            late -> "This has already started. Start now?"
            item.leadMinutes > 0 -> "Coming up soon. Ready?"
            else -> "You said you'd do this now. Start?"
        }
        return "${timeRange(startMillis, item.durationMinutes, zone, is24Hour)} · $ask"
    }

    private val SLOT_LINES = listOf(
        "You planned this for today. Got a few minutes now?",
        "This one's on today's list. Good moment to start?",
        "Still on for today? Start now, or pick a later time.",
    )

    /** "3pm", "7 a.m.", "9:15", "at 6", "till 9", "noon": a phrase naming a clock time. */
    private val CLOCK_TIME = Regex(
        """\d\s*[ap]\.?m\b|\d:\d\d|\b(at|by|till|until|from|before|after)\s+\d|\b(noon|midnight|o['’]clock)\b""",
        RegexOption.IGNORE_CASE,
    )

    /**
     * Body of a task's nudge at a slot the app picked. The user's own words
     * are used only for a task with no time, and only when they name none: a
     * missed task's phrase, or one left over from a time since cleared, is
     * about a moment that is no longer the plan.
     */
    fun slot(item: TaskItem, dayIndex: Int): String =
        item.reminderPhrase?.takeIf { item.dueAtMillis == null && it.isNotBlank() && !CLOCK_TIME.containsMatchIn(it) }
            ?: SLOT_LINES[Math.floorMod(dayIndex, SLOT_LINES.size)]

    /** Body of the nudge at the time the user pushed it to with Later (the title names the task); [late] when missed. */
    fun later(atMillis: Long, zone: ZoneId, is24Hour: Boolean, late: Boolean): String =
        if (late) "You moved this to ${clock(atMillis, zone, is24Hour)}. Start now?" else "You moved this to now. Ready to start?"

    // Ladder steps, mildest first. Each step has two variants, picked by day.
    private val CHILL = listOf(
        listOf("Gentle reminder: “%s” is today's must-do.", "Today's must-do is “%s”. Whenever you're ready."),
        listOf("Still time for “%s” today. No pressure.", "“%s” is still open. A small start counts."),
        listOf("“%s” can still happen tonight if you want it to.", "Last gentle nudge for “%s” today."),
    )
    private val NORMAL = listOf(
        listOf("Today's one must-do: “%s”. Start it now?", "Your must-do today is “%s”. Shall we?"),
        listOf("“%s” is still waiting. Ten minutes is enough to get going.", "No start on “%s” yet. Just open it and do the first bit."),
        listOf("Afternoon check: “%s” hasn't started. Want to do it now?", "“%s” is today's one thing, and the day's moving on."),
        listOf("Evening's here and “%s” is still open. Let's get it done.", "“%s” is still not done. You've got this evening."),
        listOf("Last call for “%s” today. Five minutes, right now?", "Before the day ends: “%s”. Start now?"),
    )
    private val UNHINGED = listOf(
        listOf("Today's must-do: “%s”. Let's go.", "Rise and grind: “%s” is today's one thing."),
        listOf("“%s” called. It misses you.", "Psst. “%s”. Still waiting. Still hopeful."),
        listOf("I told the other tasks about you and “%s”. They're worried.", "“%s” is starting to take this personally."),
        listOf("This is getting awkward. “%s”. Now. Please.", "I've rehearsed this nudge 40 times. “%s”?"),
        listOf("I'm not mad. I'm just refreshing your notifications. “%s”?", "Every hour you don't start “%s”, a to-do list cries."),
        listOf("The sun is setting on “%s”. Literally.", "“%s” has entered its villain era. Start it before it's too late."),
        listOf("IT IS LATE AND “%s” IS NOT DONE. One tap. Start.", "Full-screen time. “%s”. You and me. Now."),
        listOf("Final boss: “%s”. Five minutes and I'll leave you alone.", "Okay, really last one tonight: “%s”. Please?"),
    )

    private fun lines(intensity: Intensity) = when (intensity) {
        Intensity.CHILL -> CHILL
        Intensity.NORMAL -> NORMAL
        Intensity.UNHINGED -> UNHINGED
    }

    /**
     * Body of ladder step [step] of [total]. The last step always gets the
     * "last call" line, whatever its index, so a ladder cut short by a late
     * start still ends on it.
     */
    fun ladder(item: TaskItem, intensity: Intensity, step: Int, total: Int, dayIndex: Int): String {
        val all = lines(intensity)
        val index = if (step == total - 1) all.size - 1 else step.coerceAtMost(all.size - 2).coerceAtLeast(0)
        val variants = all[index]
        return variants[Math.floorMod(dayIndex, variants.size)].format(item.text)
    }

    /** Title of every ladder step. */
    fun ladderTitle(item: TaskItem): String = "Must-do: ${title(item)}"

    /** "I'll stop bugging you about this one". */
    fun stopTitle(): String = "Should I stop?"

    /** A routine can't be dropped from a nudge (that would end the series), so it isn't offered. */
    fun stopBody(item: TaskItem): String {
        val ask = if (item.isRecurring) "Keep it on your list?" else "Keep it, or drop it?"
        return "I'll stop bugging you about “${item.text}”. $ask"
    }

    // -- Timer -----------------------------------------------------------------

    fun timeUpBody(text: String): String = "Time's up: $text"

    /** A nudge's Start while another timer runs (ADR-0054): one thing at a time. */
    fun switchTitle(text: String): String = "Stop “$text” first?"

    fun switchBody(next: String): String = "Its timer is still going. Switch to “$next”?"

    /**
     * A running countdown's line: the clock time it ends, which stays true
     * after "+15 min" in overtime (a length would not).
     */
    fun countdownBody(endAtMillis: Long, zone: ZoneId, is24Hour: Boolean, locale: Locale = Locale.getDefault()): String =
        "Until ${clock(endAtMillis, zone, is24Hour, locale)} · tap Done when you finish"

    fun stillOnItTitle(text: String): String = "Still on it? $text"

    fun stillOnItBody(minutes: Long): String = "You've been at it for ${duration(minutes.toInt())}."
}
