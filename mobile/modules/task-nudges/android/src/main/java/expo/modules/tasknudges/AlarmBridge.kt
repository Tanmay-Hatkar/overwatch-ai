package expo.modules.tasknudges

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import expo.modules.ringalarm.AlarmClock
import expo.modules.ringalarm.AlarmItem
import expo.modules.ringalarm.RingConstants

/**
 * Between task nudges and the alarms a person asked for (ADR-0050).
 *
 * This module already gets every change to the tasks, whether it comes from
 * the app, the background refresh or a restart, so each re-plan hands the
 * ring-alarm module the open alarms ([sync]). What happens to an alarm comes
 * back here ([AlarmEventReceiver]), because this module can write to the
 * server with the app closed.
 */
object AlarmBridge {

    fun sync(context: Context, items: List<TaskItem>) = AlarmClock.sync(context, items.mapNotNull { it.asAlarm() })

    private fun TaskItem.asAlarm(): AlarmItem? {
        val due = dueAtMillis ?: return null
        return if (isOpen && isAlarm) AlarmItem(id, text, due, recurrence) else null
    }

    /**
     * Finish an alarm that was stopped, or that nobody answered: a one-off is
     * done, a daily or weekly one moves to its next time on the server.
     */
    fun onEvent(context: Context, commitmentId: String, event: String, lateMillis: Long, now: Long = System.currentTimeMillis()) {
        val about = mapOf("commitment_id" to commitmentId, "kind" to "alarm")
        if (event == RingConstants.EVENT_RANG) {
            NudgeStore.enqueueEvent(context, "reminder_delivered", about + mapOf("shown" to true, "late_ms" to lateMillis), now)
            return
        }
        NudgeStore.enqueueEvent(context, "reminder_response", about + mapOf("action" to event), now)
        if (event == RingConstants.EVENT_SNOOZED) return
        NudgeStore.enqueueStatus(context, commitmentId, "done")
        NudgeSyncWorker.flushSoon(context)
    }
}

/** An alarm rang, was stopped, snoozed or missed. Not exported: only our own broadcast reaches it. */
class AlarmEventReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val commitmentId = intent.getStringExtra(RingConstants.EXTRA_COMMITMENT_ID) ?: return
        val event = intent.getStringExtra(RingConstants.EXTRA_EVENT) ?: return
        AlarmBridge.onEvent(context, commitmentId, event, intent.getLongExtra(RingConstants.EXTRA_LATE_MS, 0L))
    }
}
