package expo.modules.tasknudges

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.format.DateFormat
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

    /** The timer's own Done: stop the clock, then ask (ADR-0054). */
    const val FINISH = "FINISH"
    const val YES = "YES"
    const val NOT_YET = "NOT_YET"

    /** Start this task although another one's timer is running. */
    const val SWITCH = "SWITCH"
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
                // Default importance (shown with the alerting notifications, not
                // folded under "Silent") but without sound or vibration: it is
                // posted once and then ticks quietly.
                NotificationChannel(NudgeConstants.CHANNEL_TIMER, "Task timer", NotificationManager.IMPORTANCE_DEFAULT)
                    .apply {
                        description = "The running timer for a task you started"
                        setSound(null, null)
                        enableVibration(false)
                        setShowBadge(false)
                    },
            )
        } catch (e: Exception) {
            Log.w(TAG, "Could not create channels", e)
        }
    }

    /**
     * What Android reports as "off", "silent" and "hiddenOnLockScreen", each
     * listing the kinds it applies to: "reminders", "lastCall", "timer". The
     * timer is silent by design, so it is never listed as silent. A maker's
     * own switches may not show here. Channels exist from Android 8.
     */
    fun limits(context: Context): Map<String, List<String>> {
        val channelIds = mapOf(
            "reminders" to NudgeConstants.CHANNEL_NUDGES,
            "lastCall" to NudgeConstants.CHANNEL_URGENT,
            "timer" to NudgeConstants.CHANNEL_TIMER,
        )
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return mapOf("off" to channelIds.keys.toList())
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return emptyMap()
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return emptyMap()
        val channels = channelIds.mapNotNull { (kind, id) -> manager.getNotificationChannel(id)?.let { kind to it } }
        val (off, on) = channels.partition { (_, channel) -> channel.importance == NotificationManager.IMPORTANCE_NONE }
        val silent = on.filter { (kind, channel) ->
            kind != "timer" && (channel.importance < NotificationManager.IMPORTANCE_DEFAULT || channel.sound == null)
        }
        val hidden = on.filter { (_, channel) -> channel.lockscreenVisibility == Notification.VISIBILITY_SECRET }
        return mapOf(
            "off" to off.map { it.first },
            "silent" to silent.map { it.first },
            "hiddenOnLockScreen" to hidden.map { it.first },
        )
    }

    /**
     * Whether a full-screen last call can take over the screen. Android 14+
     * lets the user (and Play policy) switch this off per app; when it is off
     * the step still arrives as a high-priority heads-up notification.
     */
    fun canUseFullScreen(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 34) return true
        return try {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).canUseFullScreenIntent()
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the full-screen permission", e)
            false
        }
    }

    /** Open the system switch for full-screen alerts (Android 14+). Returns false when there is none. */
    fun openFullScreenSettings(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 34) return false
        return try {
            val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
                .setData(Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Could not open the full-screen setting", e)
            false
        }
    }

    /** The module's own white check-circle, so the status bar shows a real glyph, not a blank square. */
    @Suppress("UNUSED_PARAMETER")
    private fun smallIcon(context: Context): Int = R.drawable.task_nudges_icon

    /** Opens the app: what tapping a notification, or the phone's next-alarm line, does. */
    fun openApp(context: Context): PendingIntent {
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

    /** Whether the timer's notification is up; true when that can't be told. */
    fun isTimerShowing(context: Context): Boolean =
        try {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.activeNotifications.any { it.id == NudgeConstants.TIMER_NOTIFICATION_ID }
        } catch (e: Exception) {
            true
        }

    /** Notifications showing now: id -> the time each is about. Empty when that can't be told. */
    fun showing(context: Context): Map<Int, Long> =
        try {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.activeNotifications.associate { it.id to it.notification.`when` }
        } catch (e: Exception) {
            emptyMap()
        }

    /** Clear every notification the app has posted (sign-out): they name the old account's tasks. */
    fun cancelAll(context: Context) {
        try {
            NotificationManagerCompat.from(context).cancelAll()
        } catch (e: Exception) {
            // best-effort
        }
    }

    /**
     * Post a nudge. A ladder stop asks Keep / Drop (only Keep unless
     * [canDrop]); everything else offers Start / Done / Later. A full-screen
     * step also launches [NudgeAlertActivity].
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
        canDrop: Boolean,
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
            if (canDrop) add(DROP, "Drop it")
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

    /** Swap a nudge's buttons for the Later choices, quietly; Drop only when [canDrop]. */
    fun postLaterMenu(
        context: Context,
        commitmentId: String,
        key: String,
        kind: String,
        title: String?,
        canDrop: Boolean,
        postedAt: Long,
    ) {
        ensureChannels(context)
        val builder = NotificationCompat.Builder(context, NudgeConstants.CHANNEL_NUDGES)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(title ?: "Later")
            .setContentText("When should I remind you again?")
            .setWhen(postedAt)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openApp(context))
            .setAutoCancel(true)
        builder.addAction(0, "In 1 hr", actionIntent(context, LATER_1H, commitmentId, key, kind, postedAt))
        builder.addAction(0, "Tonight", actionIntent(context, TONIGHT, commitmentId, key, kind, postedAt))
        if (canDrop) builder.addAction(0, "Drop it", actionIntent(context, DROP, commitmentId, key, kind, postedAt))
        notify(context, notificationId(commitmentId), builder)
    }

    /**
     * Make [this] the task's live card, like a ride's trip card (ADR-0045):
     * Android 16+ keeps it open at the top of the shade and the lock screen,
     * with a chip in the status bar while other apps are open. The chip shows
     * the running clock from the chronometer. Older versions ignore the
     * request and show the ordinary ongoing notification. PUBLIC, so the lock
     * screen shows the task and its clock even when the phone hides sensitive
     * notification content there. MIUI also hides a notification from the lock
     * screen once it was seen unlocked; MIUI's own "kept" extra is meant to
     * prevent that (ADR-0047, not yet confirmed). Other phones ignore it.
     */
    private fun NotificationCompat.Builder.asLiveTimer(): NotificationCompat.Builder =
        setOngoing(true)
            .setRequestPromotedOngoing(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addExtras(Bundle().apply { putBoolean(NudgeConstants.EXTRA_MIUI_KEPT_ON_KEYGUARD, true) })

    /**
     * The ongoing timer: a live countdown to the planned end, or a count-up,
     * drawn by the system clock so it ticks without the app running.
     */
    fun postTimer(context: Context, timer: TimerState, now: Long) {
        if (timer.isRunning && timer.isCountdown && (timer.remainingMillis(now) ?: 1L) <= 0L) {
            postTimeUp(context, timer, now, alert = false)
            return
        }
        ensureChannels(context)
        val builder = NotificationCompat.Builder(context, NudgeConstants.CHANNEL_TIMER)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(timer.text)
            .asLiveTimer()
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
            val end = timer.endAtMillis(now)
            builder.setContentText(
                if (end != null) {
                    NudgeCopy.countdownBody(end, java.time.ZoneId.systemDefault(), DateFormat.is24HourFormat(context))
                } else {
                    "Counting up · tap Done when you finish"
                },
            )
            add(PAUSE, "Pause")
            // More time only means something on a countdown (a count-up has no end).
            if (timer.isCountdown) add(EXTEND, "+${NudgeConstants.EXTEND_MINUTES} min")
        } else {
            // No running clock for the chip to show, so it says why.
            builder.setShowWhen(false).setUsesChronometer(false).setShortCriticalText("Paused")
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
        add(FINISH, "Done")
        notify(context, NudgeConstants.TIMER_NOTIFICATION_ID, builder)
    }

    /**
     * "Did you do it? Time's up: X" when a countdown reaches zero. It
     * replaces the timer notification (one notification per running task),
     * counts the overtime up, and alerts once unless [alert] is false (a
     * repost after a reboot or a swipe).
     */
    fun postTimeUp(context: Context, timer: TimerState, now: Long, alert: Boolean = true) {
        ensureChannels(context)
        val builder = askBuilder(context, SessionCopy.question(), NudgeCopy.timeUpBody(timer.text), alert).asLiveTimer().setSilent(!alert)
        timer.endAtMillis(now)?.let { end ->
            builder.setUsesChronometer(true).setShowWhen(true).setWhen(end).setChronometerCountDown(false)
        }
        builder.addAction(0, "Yes", actionIntent(context, YES, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "Not yet", actionIntent(context, NOT_YET, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "+${NudgeConstants.EXTEND_MINUTES} min", actionIntent(context, EXTEND, timer.commitmentId, "timer", "timer", now))
        notify(context, NudgeConstants.TIMER_NOTIFICATION_ID, builder)
    }

    /** "Still on it?" on a long count-up; replaces the timer notification. */
    fun postStillOnIt(context: Context, timer: TimerState, now: Long) {
        ensureChannels(context)
        val builder = askBuilder(context, NudgeCopy.stillOnItTitle(timer.text), NudgeCopy.stillOnItBody(timer.elapsedMillis(now) / 60_000L), true).asLiveTimer()
        builder.setUsesChronometer(true).setShowWhen(true).setWhen(timer.chronometerBaseMillis(now)).setChronometerCountDown(false)
        builder.addAction(0, "Still on it", actionIntent(context, STILL_ON, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "Pause", actionIntent(context, PAUSE, timer.commitmentId, "timer", "timer", now))
        builder.addAction(0, "Done", actionIntent(context, FINISH, timer.commitmentId, "timer", "timer", now))
        notify(context, NudgeConstants.TIMER_NOTIFICATION_ID, builder)
    }

    /**
     * "Did you do it?" once the clock has stopped, in the timer's place and
     * without a sound: the user just tapped Done, or left the timer running
     * and is told so.
     */
    fun postAsk(context: Context, session: EndedSession, now: Long) {
        ensureChannels(context)
        val title = if (session.forgotten) SessionCopy.forgottenTitle(session.text) else SessionCopy.question()
        val body = if (session.forgotten) SessionCopy.forgottenBody(session) else session.text
        val builder = askBuilder(context, title, body, alert = false)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setSilent(true)
        builder.addAction(0, "Yes", actionIntent(context, YES, session.commitmentId, "timer", "timer", now))
        builder.addAction(0, "Not yet", actionIntent(context, NOT_YET, session.commitmentId, "timer", "timer", now))
        notify(context, NudgeConstants.TIMER_NOTIFICATION_ID, builder)
    }

    /** The session's one line, after an answer given on a notification. */
    fun postSummary(context: Context, session: EndedSession) {
        ensureChannels(context)
        val line = SessionCopy.line(session)
        val builder = askBuilder(context, session.text, line, alert = false)
            .setStyle(NotificationCompat.BigTextStyle().bigText(line))
            .setSilent(true)
            .setAutoCancel(true)
        notify(context, NudgeConstants.TIMER_NOTIFICATION_ID, builder)
    }

    /** A nudge's Start while [running] goes on: ask before stopping it, in the nudge's place. */
    fun postSwitch(context: Context, running: TimerState, commitmentId: String, text: String, key: String, kind: String, postedAt: Long) {
        ensureChannels(context)
        val builder = askBuilder(context, NudgeCopy.switchTitle(running.text), NudgeCopy.switchBody(text), alert = false)
            .setStyle(NotificationCompat.BigTextStyle().bigText(NudgeCopy.switchBody(text)))
            .setWhen(postedAt)
            .setSilent(true)
            .setAutoCancel(true)
        builder.addAction(0, "Switch", actionIntent(context, SWITCH, commitmentId, key, kind, postedAt))
        builder.addAction(0, "Later", actionIntent(context, LATER, commitmentId, key, kind, postedAt))
        notify(context, notificationId(commitmentId), builder)
    }

    /** A question about a session: on the nudge channel when it may [alert], else on the timer's silent one. */
    private fun askBuilder(context: Context, title: String, body: String, alert: Boolean) =
        NotificationCompat.Builder(context, if (alert) NudgeConstants.CHANNEL_NUDGES else NudgeConstants.CHANNEL_TIMER)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(openApp(context))
}
