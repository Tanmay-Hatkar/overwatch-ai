package expo.modules.tasknudges

/**
 * Shared constants for task nudges and the task timer (ADR-0044): times,
 * limits, notification channels, intent actions and storage names, kept in
 * one place so the planner, receivers, notifier and stores agree.
 */
object NudgeConstants {

    // -- When nudges fire ----------------------------------------------------

    /** Local minutes after midnight of the "Morning" slot. */
    const val MORNING_MINUTES = 9 * 60

    /** Local minutes after midnight of the "After lunch" slot. */
    const val AFTER_LUNCH_MINUTES = 14 * 60

    /** Local minutes after midnight of the "Evening" slot. */
    const val EVENING_MINUTES = 19 * 60

    /** Where "Later -> Tonight" moves a nudge (matches when.js TONIGHT_HOUR). */
    const val TONIGHT_MINUTES = 20 * 60

    /** "Later -> In 1 hr". */
    const val LATER_MINUTES = 60

    /** Days planned ahead, counting today, so nudges arrive even if nothing re-plans. */
    const val HORIZON_DAYS = 3

    /** A task made this recently isn't nudged in a slot sooner than this. */
    const val FRESH_TASK_GRACE_MINUTES = 15

    /**
     * A ladder step delivered this late (the clock jumped, or the phone was
     * off) is skipped: a later step covers it, and a burst of stale steps
     * gets the whole app muted by Android's notification cooldown.
     */
    const val STALE_LADDER_STEP_MINUTES = 30L

    /** A task's own nudge, or a Later, missed (the phone was off) is still shown up to this late. */
    const val CATCH_UP_MINUTES = 120L

    /** A nudge this close to a slot counts as that slot's use (no two at once). */
    const val SLOT_CLASH_MINUTES = 45L

    /** Carried-over timed tasks get a nudge for this many days, then rest. */
    const val CARRY_OVER_DAYS = 3

    /** Untimed tasks older than this stop getting nudges (they stay on Today). */
    const val PARK_AFTER_DAYS = 7

    /** Slot nudges a day for tasks without their own time (must-do excluded). */
    const val DEFAULT_DAILY_BUDGET = 3

    /** Ladder days without an answer before "I'll stop bugging you". */
    const val LADDER_IGNORED_DAYS_BEFORE_ASK = 2

    /** No ladder step after this local time. */
    const val LADDER_LAST_MINUTES = 23 * 60

    // -- Timer ---------------------------------------------------------------

    /** Count-up timers ask "Still on it?" after this long, then again each time. */
    const val STILL_ON_IT_MINUTES = 90

    /** "+15 min" on a running timer, and when a countdown ends. */
    const val EXTEND_MINUTES = 15

    /** A countdown this far past its end with no answer was forgotten: its clock is stopped (ADR-0054). */
    const val FORGOTTEN_AFTER_END_MINUTES = 30

    /** A count-up that has run this long since the user last answered was forgotten too. */
    const val FORGOTTEN_COUNT_UP_MINUTES = 3 * 60

    /** How long a finished session's summary still greets the user on the Focus tab. */
    const val SUMMARY_KEPT_HOURS = 12

    /** How long the guard remembers that a session ended; its planned block is over by then. */
    const val ENDED_KEPT_HOURS = 48

    // -- Notifications ---------------------------------------------------------

    const val CHANNEL_NUDGES = "task_nudges"
    const val CHANNEL_TIMER = "task_timer_live"
    const val CHANNEL_URGENT = "task_nudges_urgent"

    /** Notification id of the ongoing timer (and its time-up / still-on-it questions). */
    const val TIMER_NOTIFICATION_ID = 7_400_001

    // -- Intents -------------------------------------------------------------

    const val ACTION_ALARM = "expo.modules.tasknudges.action.ALARM"
    const val ACTION_BUTTON = "expo.modules.tasknudges.action.BUTTON"
    const val ACTION_CHANGED = "expo.modules.tasknudges.action.CHANGED"

    const val EXTRA_KEY = "key"
    const val EXTRA_COMMITMENT_ID = "commitmentId"
    const val EXTRA_ACTION = "action"
    const val EXTRA_KIND = "kind"
    const val EXTRA_STEP = "step"
    const val EXTRA_TITLE = "title"
    const val EXTRA_BODY = "body"
    const val EXTRA_FULL_SCREEN = "fullScreen"
    const val EXTRA_FIRE_AT = "fireAt"

    /** Meant to keep a notification on MIUI's lock screen after it was seen unlocked (ADR-0047, not yet confirmed). */
    const val EXTRA_MIUI_KEPT_ON_KEYGUARD = "miui.keptOnKeyguard"
    const val EXTRA_POSTED_AT = "postedAt"

    /** Alarm keys for the timer's own alarms (not planner nudges). */
    const val KEY_TIMER_END = "timer:end"
    const val KEY_TIMER_CHECK = "timer:check"
    const val KEY_TIMER_FORGOTTEN = "timer:forgotten"

    // -- Storage ---------------------------------------------------------------

    const val PREFS_NAME = "hyperfocus_task_nudges"

    /**
     * Shared with the focus guard module (FocusGuardService reads it): while a
     * task timer runs, this prefs file holds the running block as JSON under
     * [TIMER_BLOCK_KEY], so the timer counts as a guarded focus block.
     */
    const val TIMER_BLOCK_PREFS = "hyperfocus_task_timer"
    const val TIMER_BLOCK_KEY = "block"

    /** In the same file: the closed-from-a-notification days, so the guard drops those tasks' blocks (ADR-0045). */
    const val GUARD_CLOSED_KEY = "closedOn"

    /** In the same file: when each task's session ended, so its planned block stops guarding too (ADR-0054). */
    const val GUARD_ENDED_KEY = "endedAt"

    /** In the same file: when the paused session was paused, by task, so its planned block is paused too (ADR-0054). */
    const val GUARD_PAUSED_KEY = "pausedAt"

    /** WorkManager unique names. */
    const val WORK_PERIODIC = "task_nudges_refresh"
    const val WORK_NOW = "task_nudges_refresh_now"

    /** Background refresh period. */
    const val REFRESH_MINUTES = 60L

    /** Most telemetry entries kept while JS hasn't drained them. */
    const val EVENT_QUEUE_MAX = 500
}
