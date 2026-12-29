package expo.modules.ringalarm

/**
 * Shared constants for the Tier-2 "ring" escalation feature (ADR-0019).
 *
 * Centralized here so the module, the alarm receiver, the action receiver,
 * and the ring activity all agree on channel/action/extra names without
 * hardcoding strings in more than one place. Action strings are namespaced
 * to this module (not the consuming app's package) so the module has no
 * compile-time coupling to any specific app id.
 */
object RingConstants {

    /** Notification channel used for the (fallback / always-posted) ring notification. */
    const val CHANNEL_ID = "ring_alarm"

    /** Fired by AlarmManager when a scheduled ring goes off. Handled by [RingAlarmReceiver]. */
    const val ACTION_ALARM_FIRED = "expo.modules.ringalarm.action.RING_ALARM_FIRED"

    /** Sent by the fallback notification's actions or by RingActivity's buttons. Handled by [RingActionReceiver]. */
    const val ACTION_RING_BUTTON = "expo.modules.ringalarm.action.RING_BUTTON"

    /** Re-broadcast by [RingActionReceiver] so a live JS bridge can react immediately. */
    const val ACTION_RING_AVAILABLE = "expo.modules.ringalarm.action.RING_ACTION_AVAILABLE"

    /** Sent to tell an on-screen [RingActivity] to stop ringing (e.g. cancelled from JS). */
    const val ACTION_STOP_RING = "expo.modules.ringalarm.action.STOP_RING"

    // -- Alarms the user asked for (ADR-0050) --

    const val TAG = "HyperfocusAlarm"

    const val CHANNEL_ALARMS = "alarms"
    const val CHANNEL_MISSED = "alarms_missed"

    /** To [AlarmReceiver]: an alarm's time came, or a button on its notification. */
    const val ACTION_CLOCK_ALARM = "expo.modules.ringalarm.action.CLOCK_ALARM"
    const val ACTION_CLOCK_STOP = "expo.modules.ringalarm.action.CLOCK_STOP"
    const val ACTION_CLOCK_SNOOZE = "expo.modules.ringalarm.action.CLOCK_SNOOZE"
    const val ACTION_CLOCK_SHOW = "expo.modules.ringalarm.action.CLOCK_SHOW"

    /** To an open [AlarmActivity]: which alarms ring has changed. */
    const val ACTION_CLOCK_CHANGED = "expo.modules.ringalarm.action.CLOCK_CHANGED"

    /** What happened to an alarm, for the task-nudges module (it names this action in its manifest). */
    const val ACTION_ALARM_EVENT = "expo.modules.ringalarm.action.ALARM_EVENT"
    const val EXTRA_EVENT = "event"
    const val EXTRA_LATE_MS = "lateMs"
    const val EXTRA_AT = "at"
    const val EVENT_RANG = "rang"
    const val EVENT_STOPPED = "stop"
    const val EVENT_SNOOZED = "snooze"
    const val EVENT_MISSED = "missed"

    // Intent extra keys
    const val EXTRA_ID = "id"
    const val EXTRA_COMMITMENT_ID = "commitmentId"
    const val EXTRA_TITLE = "title"
    const val EXTRA_BODY = "body"
    /** "SNOOZE" | "DONE" */
    const val EXTRA_ACTION = "action"

    // Persisted queue (SharedPreferences) for actions taken while the JS bridge was not alive.
    const val PREFS_NAME = "overwatch_ring_actions"
    const val PREFS_KEY_QUEUE = "queue"
}
