package expo.modules.tasknudges

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log

/**
 * Turns planned nudges into AlarmManager alarms (ADR-0044).
 *
 * When the app may schedule exact alarms (USE_EXACT_ALARM /
 * SCHEDULE_EXACT_ALARM), a time the user chose is an alarm-clock alarm:
 * Android holds every other kind back, by up to an hour, for an app it
 * rates as rarely used (ADR-0047). It shows the status-bar alarm icon.
 * Times the app picked are exact and Doze-tolerant
 * (setExactAndAllowWhileIdle). Without that permission all are inexact.
 *
 * Each alarm's PendingIntent is identified by its key in the Intent data, so
 * a re-plan updates or cancels exactly the alarms that changed.
 */
object NudgeScheduler {

    private const val TAG = "TaskNudges"

    /** At most this many planned alarms (Android caps an app at 500). */
    const val MAX_ALARMS = 150

    private fun alarmIntent(context: Context, key: String): Intent =
        Intent(context, NudgeAlarmReceiver::class.java)
            .setAction(NudgeConstants.ACTION_ALARM)
            .setData(Uri.parse("tasknudge-alarm://fire/" + Uri.encode(key)))
            .putExtra(NudgeConstants.EXTRA_KEY, key)

    private fun alarmManager(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

    /** Whether alarms will be exact; logged with reminder_scheduled. */
    fun canScheduleExact(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager(context).canScheduleExactAlarms()

    /**
     * Set (or move) the alarm for [key]; [extras] fill in what the receiver
     * shows. [atChosenTime]: the user picked this time, so it must be on time.
     */
    fun setAlarm(context: Context, key: String, atMillis: Long, atChosenTime: Boolean, extras: Intent.() -> Unit = {}) {
        try {
            val intent = alarmIntent(context, key).apply(extras)
            val operation = PendingIntent.getBroadcast(
                context,
                key.hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val manager = alarmManager(context)
            if (canScheduleExact(context) && atChosenTime) {
                manager.setAlarmClock(AlarmManager.AlarmClockInfo(atMillis, NudgeNotifier.openApp(context)), operation)
            } else if (canScheduleExact(context)) {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, operation)
            } else {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, operation)
            }
        } catch (e: Exception) {
            // SecurityException if exact alarms were revoked between check and call.
            Log.w(TAG, "Could not schedule $key", e)
        }
    }

    /** Cancel [key]'s alarm, if one is set. */
    fun cancelAlarm(context: Context, key: String) {
        try {
            val operation = PendingIntent.getBroadcast(
                context,
                key.hashCode(),
                alarmIntent(context, key),
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            ) ?: return
            alarmManager(context).cancel(operation)
            operation.cancel()
        } catch (e: Exception) {
            Log.w(TAG, "Could not cancel $key", e)
        }
    }

    /**
     * Make the alarms match [plan]: cancel what dropped out, set the rest.
     *
     * Returns:
     *   The nudges that are new or moved since the last reconcile, for the
     *   reminder_scheduled usage event.
     */
    fun reconcile(context: Context, plan: List<PlannedNudge>): List<PlannedNudge> {
        val previous = NudgeStore.readScheduled(context)
        val next = plan.associateBy { it.key }
        previous.keys.filter { it !in next }.forEach { cancelAlarm(context, it) }
        plan.forEach { nudge ->
            setAlarm(context, nudge.key, nudge.fireAtMillis, nudge.atChosenTime) {
                putExtra(NudgeConstants.EXTRA_COMMITMENT_ID, nudge.commitmentId)
                putExtra(NudgeConstants.EXTRA_KIND, nudge.kind.wire)
                putExtra(NudgeConstants.EXTRA_STEP, nudge.step)
                putExtra(NudgeConstants.EXTRA_TITLE, nudge.title)
                putExtra(NudgeConstants.EXTRA_BODY, nudge.body)
                putExtra(NudgeConstants.EXTRA_FULL_SCREEN, nudge.fullScreen)
                putExtra(NudgeConstants.EXTRA_FIRE_AT, nudge.fireAtMillis)
            }
        }
        NudgeStore.writeScheduled(context, plan.associate { it.key to it.fireAtMillis })
        return plan.filter { previous[it.key] != it.fireAtMillis }
    }

    /** Cancel every planned alarm (sign-out). */
    fun cancelAll(context: Context) {
        NudgeStore.readScheduled(context).keys.forEach { cancelAlarm(context, it) }
        NudgeStore.writeScheduled(context, emptyMap())
        cancelAlarm(context, NudgeConstants.KEY_TIMER_END)
        cancelAlarm(context, NudgeConstants.KEY_TIMER_CHECK)
        cancelAlarm(context, NudgeConstants.KEY_TIMER_FORGOTTEN)
    }
}
