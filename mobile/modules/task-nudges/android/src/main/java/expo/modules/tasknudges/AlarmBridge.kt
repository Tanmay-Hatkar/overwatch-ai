package expo.modules.tasknudges

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import expo.modules.ringalarm.AlarmClock
import expo.modules.ringalarm.AlarmEvent
import expo.modules.ringalarm.AlarmItem
import expo.modules.ringalarm.AlarmStore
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

    /** Hand over the open alarms, once what already happened to them is on its way to the server. */
    fun sync(context: Context, items: List<TaskItem>) {
        drain(context)
        AlarmClock.sync(context, items.mapNotNull { it.asAlarm() })
    }

    /** Queue for the server what happened to alarms since the last time, also before the phone's first unlock. */
    fun drain(context: Context) {
        val events = AlarmStore.takeEvents(context)
        events.forEach { queue(context, it) }
        if (events.any { it.event in FINISHED }) NudgeSyncWorker.flushSoon(context)
    }

    private fun TaskItem.asAlarm(): AlarmItem? {
        val due = dueAtMillis ?: return null
        return if (isOpen && isAlarm) AlarmItem(id, text, due, recurrence) else null
    }

    /**
     * An alarm that was stopped, or that nobody answered, is finished: a one-off
     * is done, a daily or weekly one moves to its next time on the server, once
     * even if the write is sent again (ADR-0052).
     */
    private fun queue(context: Context, alarm: AlarmEvent) {
        val about = mapOf("commitment_id" to alarm.id, "kind" to "alarm")
        if (alarm.event == RingConstants.EVENT_RANG) {
            val delivered = about + mapOf("shown" to true, "late_ms" to alarm.lateMillis)
            NudgeStore.enqueueEvent(context, "reminder_delivered", delivered, alarm.atMillis)
            return
        }
        NudgeStore.enqueueEvent(context, "reminder_response", about + mapOf("action" to alarm.event), alarm.atMillis)
        if (alarm.event in FINISHED) NudgeStore.enqueueStatus(context, StatusOp(alarm.id, "done", alarm.occurrenceMillis))
    }

    private val FINISHED = setOf(RingConstants.EVENT_STOPPED, RingConstants.EVENT_MISSED)
}

/** An alarm rang, was stopped, snoozed or missed. Not exported: only our own broadcast reaches it. */
class AlarmEventReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = AlarmBridge.drain(context)
}
