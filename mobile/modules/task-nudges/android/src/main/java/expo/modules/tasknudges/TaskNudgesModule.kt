package expo.modules.tasknudges

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.text.format.DateFormat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * TaskNudgesModule — the JS side's handle on task nudges and the task
 * timer (ADR-0044). The nudges themselves run natively (alarms, buttons,
 * background refresh), so JS only hands over what changes:
 *
 *  - configure / clear: API base URL + session token (sign-in / sign-out);
 *  - startFetch: numbers a commitments fetch as it starts;
 *  - sync: the latest commitments, after any load or change, with that number;
 *  - upsert: one commitment the server just returned, set at once (ADR-0050);
 *  - stopTimer: a task was done, dropped or deleted in the app;
 *  - reopenTask: a task was reopened in the app;
 *  - startSession, finishSession, answerSession, extendSession, resumeSession,
 *    dismissSession, getSession: the Focus tab's session (ADR-0054);
 *  - getSettings / setIntensity: intensity and daily budget;
 *  - is24HourClock: the phone's 12/24-hour clock setting;
 *  - notificationLimits: which notifications are off, silent or hidden;
 *  - drainEvents: usage-log events recorded natively, for upload.
 *
 * Event "changed" fires when a notification answer or a background refresh
 * changed something, or the timer ran out, so an open screen can reload.
 */
class TaskNudgesModule : Module() {

    private val changedReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            sendEvent("changed", emptyMap<String, Any>())
        }
    }

    private fun context(): Context? = appContext.reactContext?.applicationContext

    override fun definition() = ModuleDefinition {
        Name("TaskNudges")

        Events("changed")

        OnCreate {
            val context = context() ?: return@OnCreate
            NudgeNotifier.ensureChannels(context)
            val filter = IntentFilter(NudgeConstants.ACTION_CHANGED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(changedReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                context.registerReceiver(changedReceiver, filter)
            }
        }

        OnDestroy {
            try {
                context()?.unregisterReceiver(changedReceiver)
            } catch (e: Exception) {
                // not registered
            }
        }

        OnActivityEntersForeground {
            context()?.let { NudgeEngine.restoreTimer(it) }
        }

        AsyncFunction("configure") { baseUrl: String, token: String ->
            context()?.let { context ->
                NudgeConfigStore.write(context, baseUrl, token)
                NudgeSyncWorker.schedulePeriodic(context)
                NudgeSyncWorker.flushSoon(context)
            }
            true
        }

        AsyncFunction("clear") {
            context()?.let { context ->
                NudgeConfigStore.clear(context)
                NudgeSyncWorker.cancelAll(context)
                NudgeEngine.reset(context)
            }
            true
        }

        Function("startFetch") {
            NudgeEngine.fetches.start().toDouble()
        }

        /** The phone's 12/24-hour clock setting, which JavaScript can't read. */
        Function("is24HourClock") {
            context()?.let { DateFormat.is24HourFormat(it) } ?: false
        }

        /** What Android reports as off, silent or hidden, see [NudgeNotifier.limits]. */
        Function("notificationLimits") {
            context()?.let { NudgeNotifier.limits(it) } ?: emptyMap<String, List<String>>()
        }

        AsyncFunction("sync") { commitmentsJson: String, order: Double ->
            val context = context() ?: return@AsyncFunction emptyList<Map<String, Any>>()
            val config = NudgeConfigStore.read(context) ?: return@AsyncFunction emptyList<Map<String, Any>>()
            NudgeEngine.storeAndReplan(context, commitmentsJson, config, order.toLong()).map { it.toMap() }
        }

        AsyncFunction("upsert") { commitmentJson: String ->
            val context = context() ?: return@AsyncFunction false
            if (NudgeConfigStore.read(context) == null) return@AsyncFunction false
            NudgeEngine.upsert(context, commitmentJson)
            true
        }

        AsyncFunction("stopTimer") { commitmentId: String, outcome: String ->
            context()?.let { NudgeEngine.taskClosed(it, commitmentId, outcome) }
            true
        }

        AsyncFunction("reopenTask") { commitmentId: String ->
            context()?.let { NudgeEngine.taskReopened(it, commitmentId) }
            true
        }

        /** Start a session of [minutes] on a commitment the server returned. Null when it can't start. */
        AsyncFunction("startSession") { commitmentJson: String, minutes: Int ->
            val context = context() ?: return@AsyncFunction null
            if (NudgeConfigStore.read(context) == null) return@AsyncFunction null
            if (NudgeEngine.startSession(context, commitmentJson, minutes)) session(context) else null
        }

        /** Done: stop the clock; the question is then waiting. */
        AsyncFunction("finishSession") {
            context()?.let { context ->
                NudgeEngine.finish(context)
                session(context)
            }
        }

        /** Yes (done) or Not yet, also for Stop, which leaves the task open without asking. */
        AsyncFunction("answerSession") { commitmentId: String, done: Boolean ->
            context()?.let { context ->
                NudgeEngine.answerInApp(context, commitmentId, done)
                session(context)
            }
        }

        AsyncFunction("extendSession") {
            context()?.let { context ->
                NudgeEngine.extendInApp(context)
                session(context)
            }
        }

        AsyncFunction("resumeSession") {
            context()?.let { context ->
                NudgeEngine.resumeInApp(context)
                session(context)
            }
        }

        AsyncFunction("dismissSession") {
            context()?.let { NudgeEngine.dismissSummary(it) }
            true
        }

        /** The running or just-ended session, or null. */
        AsyncFunction("getSession") {
            context()?.let { session(it) }
        }

        AsyncFunction("getSettings") {
            val settings = context()?.let { NudgeStore.readSettings(it) } ?: NudgeSettings()
            mapOf("intensity" to settings.intensity.wire, "dailyBudget" to settings.dailyBudget)
        }

        AsyncFunction("setIntensity") { intensity: String ->
            context()?.let { context ->
                NudgeStore.writeSettings(context, NudgeStore.readSettings(context).copy(intensity = Intensity.fromWire(intensity)))
                NudgeEngine.replan(context)
            }
            true
        }

        AsyncFunction("drainEvents") {
            val context = context() ?: return@AsyncFunction emptyList<Map<String, Any?>>()
            NudgeStore.drainEvents(context)
        }

        // Android 14+ gates full-screen alerts behind a per-app switch that is
        // off by default for apps that aren't alarm clocks or dialers.
        AsyncFunction("canUseFullScreen") {
            val context = context()
            if (context == null) false else NudgeNotifier.canUseFullScreen(context)
        }

        AsyncFunction("openFullScreenSettings") {
            val context = context()
            if (context == null) false else NudgeNotifier.openFullScreenSettings(context)
        }
    }

    private fun session(context: Context): Map<String, Any?>? {
        val now = System.currentTimeMillis()
        val (timer, ended) = NudgeEngine.currentSession(context, now)
        return when {
            timer != null -> mapOf(
                "phase" to if (timer.isRunning) "running" else "paused",
                "commitmentId" to timer.commitmentId,
                "text" to timer.text,
                "startedAt" to timer.startedAtMillis.toDouble(),
                "elapsedMs" to timer.elapsedMillis(now).toDouble(),
                "remainingMs" to timer.remainingMillis(now)?.toDouble(),
                "at" to now.toDouble(),
            )
            ended != null -> mapOf(
                "phase" to if (ended.done == null) "asking" else "answered",
                "commitmentId" to ended.commitmentId,
                "text" to ended.text,
                "forgotten" to ended.forgotten,
                "done" to ended.done,
                "line" to SessionCopy.line(ended),
            )
            else -> null
        }
    }

    private fun PlannedNudge.toMap(): Map<String, Any> = mapOf(
        "key" to key,
        "commitmentId" to commitmentId,
        "fireAt" to fireAtMillis.toDouble(),
        "kind" to kind.wire,
        "step" to step,
        "fullScreen" to fullScreen,
    )
}
