package expo.modules.tasknudges

/**
 * Plain data the nudge planner works on (ADR-0044). No Android types, so the
 * planner, the copy and the timer run and are tested on a plain JVM.
 *
 * Times are epoch milliseconds (UTC instants). Local days are "YYYY-MM-DD"
 * keys in the device's time zone, which the caller passes in.
 */

/** One commitment, as GET /commitments returns it, reduced to what nudges need. */
data class TaskItem(
    val id: String,
    val text: String,
    val status: String,
    val dueAtMillis: Long?,
    val durationMinutes: Int?,
    val recurrence: String,
    val reminderPhrase: String?,
    val leadMinutes: Int,
    val mustDo: Boolean,
    val createdAtMillis: Long?,
    val updatedAtMillis: Long?,
    val dueOn: String? = null,
    val kind: String = "todo",
) {
    val isOpen: Boolean get() = status == "open"
    /** Has a day and no time (a follow-up, ADR-0049): it is on the list that day and never nudges. */
    val isDayTask: Boolean get() = dueOn != null
    /** Rings at its time instead of nudging (ADR-0050); the ring-alarm module does that. */
    val isAlarm: Boolean get() = kind == "alarm" && dueAtMillis != null
    val isRecurring: Boolean get() = recurrence == "daily" || recurrence == "weekly"
}

/** How hard the must-do ladder pushes (the user's setting). */
enum class Intensity(val wire: String) {
    CHILL("chill"),
    NORMAL("normal"),
    UNHINGED("unhinged"),
    ;

    companion object {
        fun fromWire(value: String?): Intensity = entries.firstOrNull { it.wire == value } ?: NORMAL
    }
}

/** The user's nudge settings. */
data class NudgeSettings(
    val intensity: Intensity = Intensity.NORMAL,
    val dailyBudget: Int = NudgeConstants.DEFAULT_DAILY_BUDGET,
)

/** What a scheduled nudge is for. */
enum class NudgeKind(val wire: String) {
    /** The one quiet nudge every task gets on its day. */
    TASK("task"),

    /** A step of the must-do escalation ladder. */
    LADDER("ladder"),

    /** "I'll stop bugging you about this one - Keep / Drop". */
    LADDER_STOP("ladder_stop"),
}

/** One notification the planner wants posted at [fireAtMillis]. */
data class PlannedNudge(
    val key: String,
    val commitmentId: String,
    val fireAtMillis: Long,
    val kind: NudgeKind,
    val step: Int,
    val title: String,
    val body: String,
    val fullScreen: Boolean,
    /** The user picked this very time (the task's own, or Later), so it must not run late (ADR-0047). */
    val atChosenTime: Boolean = false,
)

/**
 * A Done / Drop waiting to reach the server. [occurrenceMillis] is the due time
 * of the occurrence a Done finished, so the server can tell the same Done sent
 * again after a lost reply from the next one (ADR-0052); null when it has none.
 */
data class StatusOp(val commitmentId: String, val status: String, val occurrenceMillis: Long? = null)

/** Later on a nudge: remind at [atMillis], while the task still has the [dueAtMillis] it had then. */
data class Deferral(val atMillis: Long, val dueAtMillis: Long?)

/**
 * Device-side memory the planner reads, all kept by [NudgeStore]:
 *
 *  - [firedKeys]: nudges already posted, so a re-plan never repeats one;
 *  - [deferred]: commitment id -> where the user pushed it to with Later;
 *  - [closedOn]: commitment id -> local day whose occurrence was marked done or
 *    dropped from a notification, or a routine with no time done in the app, until the server's copy catches up or the user
 *    reopens it in the app;
 *  - [ladderAnchors]: must-do id -> first local day that counts toward
 *    "ignored" (moves to tomorrow whenever the user answers one of its nudges;
 *    the planner never counts from before its current due day);
 *  - [kept]: must-dos the user answered Keep for: no ladder, only the quiet
 *    nudge, and later answers don't re-arm it, until the task is unstarred,
 *    done or dropped (re-starring always unstars first);
 *  - [timerCommitmentId]: the task whose timer is running, which gets no nudges.
 */
data class PlannerState(
    val firedKeys: Set<String> = emptySet(),
    val deferred: Map<String, Deferral> = emptyMap(),
    val closedOn: Map<String, String> = emptyMap(),
    val ladderAnchors: Map<String, String> = emptyMap(),
    val kept: Set<String> = emptySet(),
    val timerCommitmentId: String? = null,
)
