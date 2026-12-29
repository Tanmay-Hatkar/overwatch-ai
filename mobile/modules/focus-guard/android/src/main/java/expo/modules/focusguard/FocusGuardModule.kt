package expo.modules.focusguard

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private class MissingContextException :
    CodedException("Android context is unavailable — module not attached to an activity")

/**
 * FocusGuardModule — the JS bridge for the Android distraction guard
 * (ADR-0034).
 *
 * JS -> native: hand over the cached plan (setPlan / clearPlan), switch the
 * guard on after in-app consent (setEnabled), read the service's real state
 * (getServiceStatus), open the system Accessibility settings, the App info
 * page or a Xiaomi settings page, list launchable apps for the picker,
 * drain answered nudges, and switch and drain the usage-log queue (ADR-0036).
 * Native -> JS: the "nudgeAnswered" event (no payload) tells a live bridge
 * to drain the queue; the queue is the single source of answers, so an
 * answer is never delivered twice.
 */
class FocusGuardModule : Module() {

    private val answeredReceiver = object : BroadcastReceiver() {
        override fun onReceive(receiverContext: Context, intent: Intent) {
            sendEvent("nudgeAnswered", emptyMap<String, Any>())
        }
    }

    override fun definition() = ModuleDefinition {
        Name("FocusGuard")

        Events("nudgeAnswered")

        OnCreate {
            val context = appContext.reactContext ?: return@OnCreate
            val filter = IntentFilter(FocusConstants.ACTION_NUDGE_ANSWERED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(answeredReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                context.registerReceiver(answeredReceiver, filter)
            }
        }

        OnDestroy {
            try {
                appContext.reactContext?.unregisterReceiver(answeredReceiver)
            } catch (e: Exception) {
                // not registered / already torn down — fine
            }
        }

        /** Replace the cached plan the service evaluates (JSON from focusGuard.js). */
        AsyncFunction("setPlan") { planJson: String ->
            val context = appContext.reactContext ?: throw MissingContextException()
            FocusGuardStore.writePlan(context, FocusPlanCodec.decode(planJson))
        }

        AsyncFunction("clearPlan") {
            val context = appContext.reactContext ?: throw MissingContextException()
            FocusGuardStore.clearPlan(context)
        }

        /** The in-app switch: true only after the user accepted the disclosure. */
        AsyncFunction("setEnabled") { enabled: Boolean ->
            val context = appContext.reactContext ?: throw MissingContextException()
            FocusGuardStore.setEnabled(context, enabled)
        }

        OnActivityEntersForeground {
            appContext.reactContext?.let { FocusGuardService.onAppOpened(it) }
        }

        /**
         * The guard's real state (ADR-0047): "enabled" is the switch in
         * Android's Accessibility settings, "running" is whether Android is
         * running the service now, and "popupBlockedAt" is when the phone last
         * kept a popup from appearing (epoch ms, 0 when the latest appeared).
         */
        AsyncFunction("getServiceStatus") {
            val context = appContext.reactContext
            mapOf(
                "enabled" to (context != null && isAccessibilityServiceOn(context)),
                "running" to FocusGuardService.isRunning,
                "popupBlockedAt" to (context?.let { FocusGuardStore.popupBlockedAt(it) } ?: 0L).toDouble(),
            )
        }

        AsyncFunction("openAccessibilitySettings") {
            val context = appContext.reactContext ?: throw MissingContextException()
            // Without CLEAR_TASK, Android brings back a Settings task left on the App info page.
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            context.startActivity(intent)
        }

        /** App info page: sideloaded builds unlock the accessibility toggle via its menu. */
        AsyncFunction("openAppSettings") {
            val context = appContext.reactContext ?: throw MissingContextException()
            context.startActivity(PhoneSettings.appInfo(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        /** Open a Xiaomi settings page by name (see [PhoneSettings.open]); false when the phone has none. */
        AsyncFunction("openPhoneSettings") { page: String ->
            val context = appContext.reactContext ?: throw MissingContextException()
            PhoneSettings.open(context, page)
        }

        /** Launchable apps (package + label) for the distracting-apps picker, Hyperfocus excluded. */
        AsyncFunction("listLaunchableApps") {
            val context = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any>>()
            launchableApps(context)
        }

        /** Switch the native half of the private usage log (ADR-0036); off drops its queue. */
        AsyncFunction("setUsageLogEnabled") { enabled: Boolean ->
            val context = appContext.reactContext ?: throw MissingContextException()
            FocusGuardStore.setUsageLogEnabled(context, enabled)
        }

        /** Usage-log entries the guard queued, as a JSON array string (read and cleared). */
        AsyncFunction("drainUsageEvents") {
            val context = appContext.reactContext ?: return@AsyncFunction "[]"
            FocusGuardStore.drainUsage(context)
        }

        /** Answered nudges waiting to be posted to POST /focus/events (read and cleared). */
        AsyncFunction("drainAnsweredNudges") {
            val context = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any>>()
            FocusGuardStore.drainOutcomes(context)
        }
    }

    private fun isAccessibilityServiceOn(context: Context): Boolean {
        return try {
            val enabled = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
            ) ?: return false
            val ours = ComponentName(context, FocusGuardService::class.java)
            val splitter = TextUtils.SimpleStringSplitter(':').apply { setString(enabled) }
            splitter.any { ComponentName.unflattenFromString(it) == ours }
        } catch (e: Exception) {
            false
        }
    }

    private fun launchableApps(context: Context): List<Map<String, Any>> {
        return try {
            val pm = context.packageManager
            val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            pm.queryIntentActivities(launcher, 0)
                .map { it.activityInfo }
                .filter { it.packageName != context.packageName }
                .distinctBy { it.packageName }
                .map { info -> info.packageName to info.loadLabel(pm).toString() }
                .sortedBy { (_, label) -> label.lowercase() }
                .map { (pkg, label) -> mapOf("packageName" to pkg, "label" to label) }
        } catch (e: Exception) {
            emptyList()
        }
    }
}
