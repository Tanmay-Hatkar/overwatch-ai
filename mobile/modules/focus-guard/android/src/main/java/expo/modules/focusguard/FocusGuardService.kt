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
 * The package name is otherwise dropped. Only while the private usage log
 * is switched on (ADR-0036) does it go into that log's queue: once when the
 * user enters a distracting app during a guarded block, and with the nudge
 * it triggered.
 */
class FocusGuardService : AccessibilityService() {

    /** The last foreground package, so a distraction is logged once per entry. */
    private var lastPackage: String? = null

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val observed = event.packageName?.toString() ?: return
        val entered = observed != lastPackage
        lastPackage = observed
        val now = System.currentTimeMillis()
        try {
            val enabled = FocusGuardStore.isEnabled(this)
            val plan = FocusGuardStore.readPlan(this)
            val block = NudgePolicy.blockToNudge(
                observedPackage = observed,
                ownPackage = packageName,
                enabled = enabled,
                plan = plan,
                nowMillis = now,
                stateOf = { key -> FocusGuardStore.readState(this, key) },
            )
            if (entered) logDistraction(observed, enabled, plan, now, nudged = block != null)
            if (block == null) return
            val state = FocusGuardStore.readState(this, block.key)
            val canSnooze = NudgePolicy.canSnooze(state)
            FocusGuardStore.writeState(this, block.key, NudgePolicy.afterLaunch(state, now))
            FocusGuardStore.enqueueUsage(this, UsageEvents.nudgeShown(block.id, observed, canSnooze, now))
            startActivity(NudgeActivity.intentFor(this, block, canSnooze, observed, now))
        } catch (e: Exception) {
            // Never crash the service: a missed nudge is better than a dead guard.
            FocusGuardStore.enqueueUsage(this, UsageEvents.nativeError("onAccessibilityEvent", e, now))
        }
    }

    /** Usage log: the user just entered a distracting app during a guarded block. */
    private fun logDistraction(observed: String, enabled: Boolean, plan: FocusPlan, now: Long, nudged: Boolean) {
        if (!enabled || observed == packageName) return
        val block = FocusRules.distractingBlock(observed, now, plan) ?: return
        FocusGuardStore.enqueueUsage(this, UsageEvents.distraction(observed, block.id, nudged, now))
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
