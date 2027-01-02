package expo.modules.tasknudges

/**
 * The task timer: the running focus session, started on the Focus tab
 * (ADR-0054) or from a nudge's Start (ADR-0044). Pure state; the notifier
 * draws it, the engine stores it.
 *
 * With a planned length it counts down to zero, then asks "Did you do it?"
 * and runs on into overtime, which is never counted. Without one it counts up until Done,
 * asking "Still on it?" every [NudgeConstants.STILL_ON_IT_MINUTES]. Pausing
 * stops the clock; time run so far is kept in [accumulatedMillis]. Left
 * unanswered for too long, it counts as forgotten ([forgottenAtMillis]).
 *
 * @property plannedMinutes the task's length, or null for a count-up.
 * @property runningSinceMillis start of the current running stretch; null while paused.
 * @property extraMinutes time added with "+15 min".
 * @property nextCheckElapsedMillis count-up only: run time at which to ask "Still on it?".
 * @property confirmedElapsedMillis run time when the user last said they were at it.
 * @property watched whether the distraction popup was working when it started.
 * @property pausedAtMillis when the user paused it; null while running.
 */
data class TimerState(
    val commitmentId: String,
    val text: String,
    val plannedMinutes: Int?,
    val startedAtMillis: Long,
    val accumulatedMillis: Long = 0L,
    val runningSinceMillis: Long? = startedAtMillis,
    val extraMinutes: Int = 0,
    val nextCheckElapsedMillis: Long = NudgeConstants.STILL_ON_IT_MINUTES * 60_000L,
    val confirmedElapsedMillis: Long = 0L,
    val watched: Boolean = false,
    val pausedAtMillis: Long? = null,
) {
    /** This session's identity for the distraction guard; pausing or extending doesn't change it. */
    val guardKey: String get() = "$commitmentId@$startedAtMillis"

    val isRunning: Boolean get() = runningSinceMillis != null
    val isCountdown: Boolean get() = plannedMinutes != null

    /** Time actually run so far (pauses excluded). */
    fun elapsedMillis(now: Long): Long =
        accumulatedMillis + (runningSinceMillis?.let { maxOf(0L, now - it) } ?: 0L)

    /** The run time that counts: on a countdown never more than the length asked for, so no overtime. */
    fun countedMillis(now: Long): Long = minOf(elapsedMillis(now), targetMillis() ?: Long.MAX_VALUE)

    /** Total length a countdown aims for, including added time; null for a count-up. */
    fun targetMillis(): Long? = plannedMinutes?.let { (it + extraMinutes) * MS_PER_MINUTE }

    /** Time left on a countdown (negative in overtime); null for a count-up. */
    fun remainingMillis(now: Long): Long? = targetMillis()?.let { it - elapsedMillis(now) }

    /** When a running countdown reaches zero; null when paused or counting up. */
    fun endAtMillis(now: Long): Long? {
        if (!isRunning) return null
        return remainingMillis(now)?.let { now + it }
    }

    /** When a running count-up should ask "Still on it?"; null otherwise. */
    fun checkAtMillis(now: Long): Long? {
        if (!isRunning || isCountdown) return null
        return now + maxOf(0L, nextCheckElapsedMillis - elapsedMillis(now))
    }

    /** The instant the clock would show zero (count-up: when it started, net of pauses). */
    fun chronometerBaseMillis(now: Long): Long = endAtMillis(now) ?: (now - elapsedMillis(now))

    fun pause(now: Long): TimerState =
        if (!isRunning) {
            this
        } else {
            confirmed(now).copy(accumulatedMillis = elapsedMillis(now), runningSinceMillis = null, pausedAtMillis = now)
        }

    fun resume(now: Long): TimerState = if (isRunning) this else copy(runningSinceMillis = now, pausedAtMillis = null)

    /** Add [minutes]; a countdown gets longer, a count-up's next check moves out. Resumes if paused. */
    fun extend(minutes: Int, now: Long): TimerState =
        if (isCountdown) {
            // In overtime, more time counts from now, and the overtime itself is dropped.
            resume(now).copy(accumulatedMillis = countedMillis(now), runningSinceMillis = now, extraMinutes = extraMinutes + minutes)
        } else {
            resume(now).confirmed(now).copy(nextCheckElapsedMillis = elapsedMillis(now) + minutes * MS_PER_MINUTE)
        }

    private fun confirmed(now: Long): TimerState = copy(confirmedElapsedMillis = elapsedMillis(now))

    /** The user said "Still on it" on a count-up: ask again after another stretch. */
    fun stillOnIt(now: Long): TimerState = confirmed(now).asked(now)

    /** "Still on it?" was asked, not answered: the next one comes after another stretch. */
    fun asked(now: Long): TimerState =
        copy(nextCheckElapsedMillis = elapsedMillis(now) + NudgeConstants.STILL_ON_IT_MINUTES * MS_PER_MINUTE)

    /**
     * When a running timer counts as forgotten (ADR-0054), possibly in the
     * past: a while after a countdown's end, or a long stretch of counting up
     * since the user last answered. Null while paused: that clock is stopped.
     */
    fun forgottenAtMillis(now: Long): Long? {
        if (!isRunning) return null
        endAtMillis(now)?.let { return it + NudgeConstants.FORGOTTEN_AFTER_END_MINUTES * MS_PER_MINUTE }
        return now + confirmedElapsedMillis + NudgeConstants.FORGOTTEN_COUNT_UP_MINUTES * MS_PER_MINUTE - elapsedMillis(now)
    }

    /** When it last ran, up to [now]: the pause, or the moment it counted as forgotten. Ending it later settles that day. */
    fun lastRanMillis(now: Long): Long = minOf(now, pausedAtMillis ?: forgottenAtMillis(now) ?: now)

    /**
     * The time that counts when it was forgotten: the length asked for, or on
     * a count-up what the user last confirmed (null when nothing was).
     */
    fun countedWhenForgotten(): Long? = targetMillis() ?: confirmedElapsedMillis.takeIf { it > 0L }

    /**
     * The guarded block this timer stands for while it runs, so the
     * distraction guard nudges on the user's distraction apps: from its start,
     * which pausing doesn't move, to the countdown's end (count-up: until it
     * counts as forgotten). Null while paused or in overtime.
     */
    fun guardWindow(now: Long): Pair<Long, Long>? {
        val end = endAtMillis(now) ?: forgottenAtMillis(now) ?: return null
        return if (end > now) startedAtMillis to end else null
    }

    private companion object {
        const val MS_PER_MINUTE = 60_000L
    }
}
