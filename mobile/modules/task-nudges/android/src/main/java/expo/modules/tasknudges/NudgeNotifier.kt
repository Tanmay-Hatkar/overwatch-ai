package expo.modules.tasknudges

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Draws task nudges and the task timer as notifications (ADR-0044).
 *
 * Every button is a broadcast to [NudgeActionReceiver], so it is answered
 * without opening the app. Android shows at most three buttons, so a nudge
 * offers Start / Done / Later, and Later turns the same notification into
 * In 1 hr / Tonight / Drop it.
 */
object NudgeNotifier {

    private const val TAG = "TaskNudges"

    /** Button actions (also the usage-log action names, lowercased). */
    const val START = "START"
    const val DONE = "DONE"
    const val LATER = "LATER"
    const val LATER_1H = "LATER_1H"
    const val TONIGHT = "TONIGHT"
    const val DROP = "DROP"
    const val KEEP = "KEEP"
    const val PAUSE = "PAUSE"
    const val RESUME = "RESUME"
    const val EXTEND = "EXTEND"
    const val MORE_SHORT = "MORE_SHORT"
    const val STILL_ON = "STILL_ON"

    /** One notification per task, so each ladder step replaces the last instead of piling up. */
    fun notificationId(commitmentId: String): Int = "nudge:$commitmentId".hashCode()

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(
                NotificationChannel(NudgeConstants.CHANNEL_NUDGES, "Task nudges", NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = "A nudge when it's time for something you planned" },
            )
            manager.createNotificationChannel(
                NotificationChannel(NudgeConstants.CHANNEL_URGENT, "Must-do last call", NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = "Late-day full-screen nudge for your starred must-do" },
            )
            manager.createNotificationChannel(
                NotificationChannel(NudgeConstants.CHANNEL_TIMER, "Task timer", NotificationManager.IMPORTANCE_LOW)
                    .apply {
                        description = "The running timer for a task you started"
                        setShowBadge(false)
                    },
            )
        } catch (e: Exception) {
            Log.w(TAG, "Could not create channels", e)
        }
    }

    private fun smallIcon(context: Context): Int {
        val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
        return if (id != 0) id else android.R.drawable.ic_popup_reminder
    }

    private fun openApp(context: Context): PendingIntent {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: Intent(Intent.ACTION_MAIN).setPackage(context.packageName)
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** A button's broadcast. Intent data makes each (action, task) pair its own PendingIntent. */
    fun actionIntent(context: Context, action: String, commitmentId: String, key: String, kind: String, postedAt: Long): PendingIntent {
        val intent = Intent(context, NudgeActionReceiver::class.java)
            .setAction(NudgeConstants.ACTION_BUTTON)
            .setData(Uri.parse("tasknudge://$action/" + Uri.encode(commitmentId)))
            .putExtra(NudgeConstants.EXTRA_ACTION, action)
            .putExtra(NudgeConstants.EXTRA_COMMITMENT_ID, commitmentId)
            .putExtra(NudgeConstants.EXTRA_KEY, key)
            .putExtra(NudgeConstants.EXTRA_KIND, kind)
            .putExtra(NudgeConstants.EXTRA_POSTED_AT, postedAt)
        return PendingIntent.getBroadcast(
            context,
            "$action:$commitmentId".hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun notify(context: Context, id: Int, builder: NotificationCompat.Builder): Boolean {
        return try {
            val manager = NotificationManagerCompat.from(context)
            if (!manager.areNotificationsEnabled()) return false
            manager.notify(id, builder.build())
            true
        } catch (e: SecurityException) {
            Log.w(TAG, "Notification permission missing", e)
            false
        }
    }

    fun cancel(context: Context, id: Int) {
        try {
            NotificationManagerCompat.from(context).cancel(id)
        } catch (e: Exception) {
            // best-effort
        }
    }

    /**
     * Post a nudge. A ladder stop asks Keep / Drop; everything else offers
     * Start / Done / Later. A full-screen step also launches [NudgeAlertActivity].
     *
     * Returns:
     *   Whether it was shown (false when notifications are off).
     */
    fun postNudge(
        context: Context,
        key: String,
        commitmentId: String,
        kind: String,
        title: String,
        body: String,
        fullScreen: Boolean,
        now: Long,
    ): Boolean {
        ensureChannels(context)
        val channel = if (fullScreen) NudgeConstants.CHANNEL_URGENT else NudgeConstants.CHANNEL_NUDGES
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(openApp(context))
            .setAutoCancel(true)
            .setWhen(now)
        fun add(action: String, label: String) =
            builder.addAction(0, label, actionIntent(context, action, commitmentId, key, kind, now))
        if (kind == NudgeKind.LADDER_STOP.wire) {
            add(KEEP, "Keep")
            add(DROP, "Drop it")
        } else {
            add(START, "Start")
            add(DONE, "Done")
            add(LATER, "Later")
        }
        if (fullScreen) {
            builder.setCategory(NotificationCompat.CATEGORY_ALARM)
            builder.setFullScreenIntent(NudgeAlertActivity.pendingIntent(context, key, commitmentId, kind, title, body, now), true)
        }
        return notify(context, notificationId(commitmentId), builder)
    }

    /** Swap a nudge's buttons for the Later choices, quietly. */
    fun postLaterMenu(context: Context, commitmentId: String, key: String, kind: String, title: String?, postedAt: Long) {
        ensureChannels(context)
        val builder = NotificationCompat.Builder(context, NudgeConstants.CHANNEL_NUDGES)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(title ?: "Later")
            .setContentText("When should I remind you again?")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openApp(context))
            .setAutoCancel(true)
        builder.addAction(0, "In 1 hr", actionIntent(context, LATER_1H, commitmentId, key, kind, postedAt))
        builder.addAction(0, "Tonight", actionIntent(context, TONIGHT, commitmentId, key, kind, postedAt))
        builder.addAction(0, "Drop it", actionIntent(context, DROP, commitmentId, key, kind, postedAt))
        notify(context, notificationId(commitmentId), builder)
    }

    /**
     * The ongoing timer: a live countdown to the planned end, or a count-up,
     * drawn by the system clock so it ticks without the app running.
     */
    fun postTimer(context: Context, timer: TimerState, now: Long) {
        ensureChannels(context)
        val builder = NotificationCompat.Builder(context, NudgeConstants.CHANNEL_TIMER)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(timer.text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setContentIntent(openApp(context))
        fun add(action: String, label: String) =
            builder.addAction(0, label, actionIntent(context, action, timer.commitmentId, "timer", "timer", now))
        if (timer.isRunning) {
            builder.setUsesChronometer(true)
                .setShowWhen(true)
                .setWhen(timer.chronometerBaseMillis(now))
                .setChronometerCountDown(timer.isCountdown)
            val target = timer.targetMillis()
            builder.setContentText(
                if (target != null) {
                    "Left of ${NudgeCopy.duration((target / 60_000L).toInt())} · tap Done when you finish"
                } else {
                    "Counting up · tap Done when you finish"
                },
            )
            add(PAUSE, "Pause")
            add(EXTEND, "+${NudgeConstants.EXTEND_MINUTES} min")
        } else {
            builder.setShowWhen(false).setUsesChronometer(false)
            val left = timer.remainingMillis(now)
            builder.setContentText(
                if (left != null) {
                    "Paused · ${NudgeCopy.duration(maxOf(0L, left / 60_000L).toInt())} left"
                } else {
                    "Paused · ${NudgeCopy.duration((timer.elapsedMillis(now) / 60_000L).toInt())} so far"
                },
            )
            add(RESUME, "Resume")
        }
        add(DONE, "Done")
        notify(context, NudgeConstants.TIMER_NOTIFICATION_ID, builder)
    }

    /** "Time's up: X. Done, or more time?" when a countdown reaches zero. */
    fun postTimeUp(context: Context, timer: TimerState, now: Long) {
        ensureChannels(context)
        val builder = askBuilder(context, NudgeCopy.timeUpTitle(timer.text), NudgeCopy.timeUpBody())
        builder.addAction(0, "Done", actionIntent(context, DONE, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "+${NudgeConstants.MORE_TIME_SHORT_MINUTES} min", actionIntent(context, MORE_SHORT, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "+${NudgeConstants.EXTEND_MINUTES} min", actionIntent(context, EXTEND, timer.commitmentId, "timer", "timer", now))
        notify(context, NudgeConstants.TIMER_ASK_NOTIFICATION_ID, builder)
    }

    /** "Still on it?" on a long count-up. */
    fun postStillOnIt(context: Context, timer: TimerState, now: Long) {
        ensureChannels(context)
        val builder = askBuilder(context, NudgeCopy.stillOnItTitle(timer.text), NudgeCopy.stillOnItBody(timer.elapsedMillis(now) / 60_000L))
        builder.addAction(0, "Still on it", actionIntent(context, STILL_ON, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "Pause", actionIntent(context, PAUSE, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "Done", actionIntent(context, DONE, timer.commitmentId, "timer", "timer", now))
        notify(context, NudgeConstants.TIMER_ASK_NOTIFICATION_ID, builder)
    }

    private fun askBuilder(context: Context, title: String, body: String) =
        NotificationCompat.Builder(context, NudgeConstants.CHANNEL_NUDGES)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(openApp(context))
            .setAutoCancel(true)
}
