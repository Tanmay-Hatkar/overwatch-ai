package expo.modules.ringalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.text.format.DateFormat
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.Date

/**
 * The notifications of an alarm (ADR-0050): the one that opens [AlarmActivity]
 * over the lock screen while it rings, with Stop and Snooze on it, and the
 * quiet "Missed alarm". The channel itself is silent: [AlarmService] makes the
 * sound, so it goes on until answered.
 */
object AlarmNotifier {

    const val RINGING_ID = 7_400_101

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(RingConstants.CHANNEL_ALARMS, "Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Alarms you asked for. Turning this off hides Stop and Snooze."
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            },
        )
        manager.createNotificationChannel(
            NotificationChannel(RingConstants.CHANNEL_MISSED, "Missed alarms", NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = "An alarm that rang without an answer, or while the phone was off" },
        )
    }

    /** Whether the ringing notification, and so the full-screen alarm, can show at all. */
    fun canShow(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
        ensureChannels(context)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return manager.getNotificationChannel(RingConstants.CHANNEL_ALARMS)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    fun clock(context: Context, atMillis: Long): String = DateFormat.getTimeFormat(context).format(Date(atMillis))

    fun openApp(context: Context): PendingIntent {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: Intent(Intent.ACTION_MAIN).setPackage(context.packageName)
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun action(context: Context, action: String, id: String): PendingIntent = PendingIntent.getBroadcast(
        context,
        id.hashCode(),
        Intent(context, AlarmReceiver::class.java)
            .setAction(action)
            .setData(Uri.parse("hyperfocus-alarm://button/" + Uri.encode(id)))
            .putExtra(RingConstants.EXTRA_COMMITMENT_ID, id),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /** The notification of [alarm] while it rings; a null [item] can only be a moment's gap. */
    fun ringing(context: Context, alarm: RingingAlarm?, item: AlarmItem?): Notification {
        ensureChannels(context)
        val screen = PendingIntent.getActivity(
            context,
            RINGING_ID,
            AlarmActivity.intent(context),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(context, RingConstants.CHANNEL_ALARMS)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(item?.text ?: "Alarm")
            .setContentText("Alarm · " + clock(context, alarm?.sinceMillis ?: System.currentTimeMillis()))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            .setOngoing(true)
        if (alarm != null) {
            builder
                .addAction(0, "Stop", action(context, RingConstants.ACTION_CLOCK_STOP, alarm.id))
                .addAction(0, "Snooze ${AlarmPlan.SNOOZE_MINUTES} min", action(context, RingConstants.ACTION_CLOCK_SNOOZE, alarm.id))
                .setDeleteIntent(action(context, RingConstants.ACTION_CLOCK_SHOW, alarm.id))
        }
        return builder.build()
    }

    fun postMissed(context: Context, item: AlarmItem, atMillis: Long) {
        try {
            ensureChannels(context)
            val notification = NotificationCompat.Builder(context, RingConstants.CHANNEL_MISSED)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Missed alarm")
                .setContentText("${item.text} · ${clock(context, atMillis)}")
                .setContentIntent(openApp(context))
                .setAutoCancel(true)
                .build()
            NotificationManagerCompat.from(context).notify("missed:${item.id}".hashCode(), notification)
        } catch (e: SecurityException) {
            Log.w(RingConstants.TAG, "Notifications are off; a missed alarm can't be shown", e)
        }
    }
}
