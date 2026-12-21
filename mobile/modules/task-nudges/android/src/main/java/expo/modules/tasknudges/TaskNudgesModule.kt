package expo.modules.tasknudges

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * TaskNudgesModule — the JS side's handle on task nudges and the task
 * timer (ADR-0044). The nudges themselves run natively (alarms, buttons,
 * background refresh), so JS only hands over what changes:
 *
 *  - configure / clear: API base URL + session token (sign-in / sign-out);
 *  - sync: the latest commitments, after any load or change;
 *  - getSettings / setSettings: intensity and daily budget;
 *  - startTimer / stopTimer / getTimer: the in-app Start;
 *  - drainEvents: usage-log events recorded natively, for upload.
 *
 * Event "changed" fires when a notification answer or a background refresh
 * changed something, so an open Today screen can reload.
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

        AsyncFunction("sync") { commitmentsJson: String ->
            val context = context() ?: return@AsyncFunction emptyList<Map<String, Any>>()
            NudgeStore.writeItemsJson(context, commitmentsJson)
            NudgeEngine.replan(context).map { it.toMap() }
        }

        AsyncFunction("replan") {
            val context = context() ?: return@AsyncFunction emptyList<Map<String, Any>>()
            NudgeEngine.replan(context).map { it.toMap() }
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

        AsyncFunction("startTimer") { commitmentId: String ->
            context()?.let { context ->
                val now = System.currentTimeMillis()
                NudgeEngine.apply(context, NudgeNotifier.START, commitmentId, now, source = "app")
                NudgeEngine.replan(context, now)
            }
            true
        }

        AsyncFunction("stopTimer") { done: Boolean ->
            val context = context()
            val timer = context?.let { NudgeStore.readTimer(it) }
            if (context != null && timer != null) {
                val now = System.currentTimeMillis()
                // Done in the app is saved through the API by JS; only the timer stops here.
                NudgeEngine.stopTimer(context, now, if (done) "done" else "stopped")
                NudgeEngine.replan(context, now)
            }
            timer?.commitmentId
        }

        AsyncFunction("getTimer") {
            val context = context() ?: return@AsyncFunction null
            val timer = NudgeStore.readTimer(context) ?: return@AsyncFunction null
            val now = System.currentTimeMillis()
            mapOf(
                "commitmentId" to timer.commitmentId,
                "plannedMinutes" to timer.plannedMinutes,
                "running" to timer.isRunning,
                "elapsedMs" to timer.elapsedMillis(now).toDouble(),
                "remainingMs" to timer.remainingMillis(now)?.toDouble(),
            )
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

    private fun PlannedNudge.toMap(): Map<String, Any> = mapOf(
        "key" to key,
        "commitmentId" to commitmentId,
        "fireAt" to fireAtMillis.toDouble(),
        "kind" to kind.wire,
        "step" to step,
        "fullScreen" to fullScreen,
    )
}
