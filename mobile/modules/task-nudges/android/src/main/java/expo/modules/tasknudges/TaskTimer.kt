package expo.modules.tasknudges

/**
 * The task timer started from a nudge's Start (ADR-0044). Pure state; the
 * notifier draws it, the engine stores it.
 *
 * With a planned length it counts down to zero, then asks "Done, or more
 * time?" and keeps counting into overtime. Without one it counts up until
 * Done, asking "Still on it?" every [NudgeConstants.STILL_ON_IT_MINUTES].
 * Pausing stops the clock; time run so far is kept in [accumulatedMillis].
 *
 * @property plannedMinutes the task's length, or null for a count-up.
 * @property runningSinceMillis start of the current running stretch; null while paused.
 * @property extraMinutes time added with "+30 min" or "more time".
 * @property nextCheckElapsedMillis count-up only: run time at which to ask "Still on it?".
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
) {
    val isRunning: Boolean get() = runningSinceMillis != null
    val isCountdown: Boolean get() = plannedMinutes != null

    /** Time actually run so far (pauses excluded). */
    fun elapsedMillis(now: Long): Long =
        accumulatedMillis + (runningSinceMillis?.let { maxOf(0L, now - it) } ?: 0L)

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
        if (!isRunning) this else copy(accumulatedMillis = elapsedMillis(now), runningSinceMillis = null)

    fun resume(now: Long): TimerState = if (isRunning) this else copy(runningSinceMillis = now)

    /** Add [minutes]; a countdown gets longer, a count-up's next check moves out. Resumes if paused. */
    fun extend(minutes: Int, now: Long): TimerState {
        val running = resume(now)
        return if (isCountdown) {
            // In overtime, more time counts from now, not from the old end.
            val overtime = maxOf(0L, -(running.remainingMillis(now) ?: 0L))
            val overtimeMinutes = ((overtime + MS_PER_MINUTE - 1) / MS_PER_MINUTE).toInt()
            running.copy(extraMinutes = extraMinutes + overtimeMinutes + minutes)
        } else {
            running.copy(nextCheckElapsedMillis = elapsedMillis(now) + minutes * MS_PER_MINUTE)
        }
    }

    /** "Still on it" on a count-up: ask again after another stretch. */
    fun stillOnIt(now: Long): TimerState =
        copy(nextCheckElapsedMillis = elapsedMillis(now) + NudgeConstants.STILL_ON_IT_MINUTES * MS_PER_MINUTE)

    /** Whole minutes actually run, rounded to the nearest minute. */
    fun actualMinutes(now: Long): Int = ((elapsedMillis(now) + MS_PER_MINUTE / 2) / MS_PER_MINUTE).toInt()

    /**
     * The guarded block this timer stands for while it runs, so the
     * distraction guard nudges on the user's distraction apps: from the
     * current running stretch to the countdown's end (count-up: a long
     * window, closed by Done or Pause). Null while paused or in overtime.
     */
    fun guardWindow(now: Long): Pair<Long, Long>? {
        val since = runningSinceMillis ?: return null
        val end = endAtMillis(now) ?: (now + NudgeConstants.COUNT_UP_GUARD_HOURS * 60 * MS_PER_MINUTE)
        return if (end > now) since to end else null
    }

    private companion object {
        const val MS_PER_MINUTE = 60_000L
    }
}
