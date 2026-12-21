package expo.modules.tasknudges

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** A planned nudge's (or the timer's) alarm went off. Not exported: only our own alarms reach it. */
class NudgeAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        NudgeEngine.onAlarm(context, intent)
    }
}

/** A button on a nudge, the timer or the full-screen alert. Not exported. */
class NudgeActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        NudgeEngine.onAction(context, intent)
    }
}

/**
 * Alarms don't survive a reboot, an app update, or a clock/time-zone change
 * the way they were set, so re-plan, redraw a running timer, and refresh
 * from the server. Exported for the system broadcasts it listens to; it
 * takes no input from the Intent.
 */
class NudgeBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        NudgeEngine.replan(context)
        NudgeEngine.repostTimer(context)
        NudgeSyncWorker.schedulePeriodic(context)
        NudgeSyncWorker.flushSoon(context)
    }
}
