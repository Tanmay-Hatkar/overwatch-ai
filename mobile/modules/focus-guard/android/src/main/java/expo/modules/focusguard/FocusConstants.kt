package expo.modules.focusguard

/**
 * Shared constants for the distraction guard (ADR-0034).
 *
 * Centralized so the module, the accessibility service, the nudge screen
 * and the stores agree on names and timings without repeating literals.
 * Action strings are namespaced to this module, not the consuming app's
 * package, so the module has no compile-time coupling to an app id.
 */
object FocusConstants {

    /** How long "Take 5 minutes" keeps the nudge quiet. */
    const val SNOOZE_MS: Long = 5 * 60 * 1000L

    /** How long after "Go back" or a dismissal before the block can nudge again. */
    const val REARM_MS: Long = 2 * 60 * 1000L

    /** Quiet window after launching a nudge, so one burst of window events opens one screen. */
    const val LAUNCH_DEBOUNCE_MS: Long = 10 * 1000L

    /** How long a launched nudge may take to appear before it counts as blocked by the phone. */
    const val APPEAR_TIMEOUT_MS: Long = 3 * 1000L

    /** Broadcast when the user answers a nudge, so a live JS bridge drains the queue at once. */
    const val ACTION_NUDGE_ANSWERED = "expo.modules.focusguard.action.NUDGE_ANSWERED"

    // Intent extras for the nudge screen and its answer broadcast.
    const val EXTRA_BLOCK_ID = "blockId"
    const val EXTRA_BLOCK_START = "blockStart"
    const val EXTRA_BLOCK_END = "blockEnd"
    const val EXTRA_TEXT = "text"
    const val EXTRA_PHRASE = "reminderPhrase"
    const val EXTRA_SESSION = "session"
    const val EXTRA_COUNT_UP = "countUp"
    const val EXTRA_CAN_SNOOZE = "canSnooze"
    const val EXTRA_PACKAGE = "observedPackage"
    const val EXTRA_LAUNCH_TOKEN = "launchToken"

    /** Most usage-log entries kept while JS hasn't drained them (ADR-0036). */
    const val USAGE_QUEUE_MAX = 500

    // SharedPreferences (all private to the app).
    const val PREFS_NAME = "overwatch_focus_guard"

    /**
     * Written by the task-nudges module while a task timer runs (ADR-0044):
     * the running timer as one guarded block (same JSON fields as a cached
     * plan block), so a started task is guarded like a planned focus block.
     */
    const val TIMER_BLOCK_PREFS = "hyperfocus_task_timer"
    const val TIMER_BLOCK_KEY = "block"

    /**
     * In the same file (ADR-0045): {task id: "YYYY-MM-DD"} for tasks finished
     * or dropped on a notification, so the popup stops before the app next
     * runs and syncs a new plan.
     */
    const val CLOSED_ON_KEY = "closedOn"

    /**
     * In the same file (ADR-0054): {task id: epoch millis} for sessions that
     * ended with the task still open, so its planned block stops guarding too.
     */
    const val ENDED_AT_KEY = "endedAt"

    /** In the same file (ADR-0054): {task id: epoch millis} for the session paused now; absent when none is. */
    const val PAUSED_AT_KEY = "pausedAt"
    const val PREFS_KEY_PLAN = "plan"
    const val PREFS_KEY_ENABLED = "enabled"
    const val PREFS_KEY_SESSION = "session"
    const val PREFS_KEY_NUDGE_STATE = "nudgeState"
    const val PREFS_KEY_OUTCOME_QUEUE = "outcomeQueue"
    const val PREFS_KEY_USAGE_ENABLED = "usageLogEnabled"
    const val PREFS_KEY_USAGE_QUEUE = "usageQueue"
    const val PREFS_KEY_BLOCKED_AT = "popupBlockedAt"
}
