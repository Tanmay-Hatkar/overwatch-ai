package expo.modules.tasknudges

/**
 * A focus session whose clock has stopped (ADR-0054): what "Did you do it?"
 * is about, and what the one line after it says. Kept until the user moves on,
 * so the question survives the app being closed.
 *
 * @property countedMillis the time that counts; null when the timer was left
 *   running with nothing to say how long the user was really at it.
 * @property drifts popups that appeared during it; [cameBack] times Go back
 *   was chosen on one.
 * @property watched the popup was set up and working throughout, so no drifts
 *   really means none.
 * @property forgotten the clock was stopped for the user, see [TimerState.forgottenAtMillis].
 * @property endedAtMillis when it last ran ([TimerState.lastRanMillis]); once
 *   answered, when that was.
 * @property done the answer: true for Yes, false for Not yet or Stop, null
 *   while it is still to be asked.
 */
data class EndedSession(
    val commitmentId: String,
    val text: String,
    val countedMillis: Long?,
    val drifts: Int,
    val cameBack: Int,
    val watched: Boolean,
    val forgotten: Boolean,
    val endedAtMillis: Long,
    val done: Boolean? = null,
) {
    fun answered(done: Boolean, now: Long): EndedSession = copy(done = done, endedAtMillis = now)

    /** Whether the summary is too old to still be worth opening the app on. */
    fun isStale(now: Long): Boolean =
        done != null && now - endedAtMillis > NudgeConstants.SUMMARY_KEPT_HOURS * 60 * 60_000L
}

/** The words of a finished session. Pure. */
object SessionCopy {

    fun question(): String = "Did you do it?"

    fun forgottenTitle(text: String): String = "Did you finish “$text”?"

    fun forgottenBody(session: EndedSession): String = when (session.countedMillis) {
        null -> "The timer was left running, so it was stopped and no time was counted."
        else -> "The timer was left running, so it was stopped at ${minutes(session.countedMillis)}."
    }

    /** "45 minutes. Drifted twice, came back twice." */
    fun line(session: EndedSession): String =
        listOfNotNull(
            if (session.countedMillis == null) {
                "The timer was left running, so no time was counted."
            } else {
                minutes(session.countedMillis).replaceFirstChar { it.uppercase() } + "."
            },
            drifts(session),
        ).joinToString(" ")

    /** Null when the popup wasn't there to notice: it can't claim there were none. */
    private fun drifts(session: EndedSession): String? = when {
        session.drifts > 0 && session.cameBack > 0 -> "Drifted ${times(session.drifts)}, came back ${times(session.cameBack)}."
        session.drifts > 0 -> "Drifted ${times(session.drifts)}."
        session.watched -> "No drifts."
        else -> null
    }

    private fun times(n: Int): String = when (n) {
        1 -> "once"
        2 -> "twice"
        else -> "$n times"
    }

    /** "1 minute", "45 minutes", "1 hour 30 minutes", to the nearest minute. */
    private fun minutes(millis: Long): String {
        val total = ((millis + 30_000L) / 60_000L).toInt()
        if (total == 0) return "less than a minute"
        return listOfNotNull(
            count(total / 60, "hour").takeIf { total >= 60 },
            count(total % 60, "minute").takeIf { total % 60 > 0 },
        ).joinToString(" ")
    }

    private fun count(n: Int, unit: String): String = if (n == 1) "1 $unit" else "$n ${unit}s"
}
