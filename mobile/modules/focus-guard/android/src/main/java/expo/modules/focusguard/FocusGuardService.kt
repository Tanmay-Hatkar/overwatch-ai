package expo.modules.focusguard

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

/**
 * The distraction guard's accessibility service (ADR-0034).
 *
 * Deliberately narrow, per res/xml/focus_guard_service.xml: it subscribes
 * only to TYPE_WINDOW_STATE_CHANGED, cannot retrieve window content, and
 * performs no gestures or global actions. From each event it reads one
 * thing, the foreground package name, and passes it to the pure rules
 * ([NudgePolicy.blockToNudge] -> [FocusRules]). The only thing it ever
 * does is open this app's own [NudgeActivity].
 *
 * The package name is never stored, logged or sent anywhere: it is
 * compared with the cached plan and dropped.
 */
class FocusGuardService : AccessibilityService() {

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val observed = event.packageName?.toString() ?: return
        try {
            val now = System.currentTimeMillis()
            val block = NudgePolicy.blockToNudge(
                observedPackage = observed,
                ownPackage = packageName,
                enabled = FocusGuardStore.isEnabled(this),
                plan = FocusGuardStore.readPlan(this),
                nowMillis = now,
                stateOf = { key -> FocusGuardStore.readState(this, key) },
            ) ?: return
            val state = FocusGuardStore.readState(this, block.key)
            FocusGuardStore.writeState(this, block.key, NudgePolicy.afterLaunch(state, now))
            startActivity(NudgeActivity.intentFor(this, block, NudgePolicy.canSnooze(state)))
        } catch (e: Exception) {
            // Never crash the service: a missed nudge is better than a dead guard.
        }
    }

    override fun onInterrupt() {
        // Nothing to interrupt: the service gives no spoken or haptic feedback.
    }

    companion object {
        /** Intent flags for opening the nudge from a service context. */
        internal const val NUDGE_FLAGS = Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
    }
}
