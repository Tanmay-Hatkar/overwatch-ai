package expo.modules.focusguard

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent

/**
 * The distraction guard's accessibility service (ADR-0034).
 *
 * Deliberately narrow, per res/xml/focus_guard_service.xml: it subscribes
 * only to TYPE_WINDOW_STATE_CHANGED, cannot retrieve window content, and
 * performs no gestures or global actions. From each event it reads one
 * thing, the foreground package name, and passes it to the pure rules
 * ([NudgePolicy.blockToNudge] -> [FocusRules]). The only thing it ever
 * does is open this app's own [NudgeActivity], and note when the phone kept
 * it from appearing (ADR-0047).
 *
 * The package name is otherwise dropped. Only while the private usage log
 * is switched on (ADR-0036) does it go into that log's queue: once when the
 * user enters a distracting app during a guarded block, and with the nudge
 * it triggered.
 */
class FocusGuardService : AccessibilityService() {

    /** The last foreground package, so a distraction is logged once per entry. */
    private var lastPackage: String? = null

    private val handler = Handler(Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        isRunning = true
    }

    override fun onUnbind(intent: Intent?): Boolean {
        isRunning = false
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        isRunning = false
        super.onDestroy()
    }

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
            launchNudge(block, observed)
        } catch (e: Exception) {
            // Never crash the service: a missed nudge is better than a dead guard.
            FocusGuardStore.enqueueUsage(this, UsageEvents.nativeError("onAccessibilityEvent", e, now))
        }
    }

    /** Open the nudge. [NudgeActivity] records it as shown once it is on screen. */
    private fun launchNudge(block: GuardedBlock, observed: String) {
        val token = launches.begin(block.key, SystemClock.elapsedRealtime()) ?: return
        launching = Launching(block.id, observed)
        handler.postDelayed({ if (launches.gaveUp(token)) recordBlocked(this) }, FocusConstants.APPEAR_TIMEOUT_MS)
        val canSnooze = NudgePolicy.canSnooze(FocusGuardStore.readState(this, block.key))
        startActivity(NudgeActivity.intentFor(this, block, canSnooze, observed, token))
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

    /** What the latest launched nudge is about, for the usage log. */
    private data class Launching(val blockId: String, val observedPackage: String)

    companion object {
        /** Nudges on their way to the screen; [NudgeActivity] settles them. */
        internal val launches = NudgeLaunchTracker()

        private var launching: Launching? = null

        /**
         * Whether Android is running the guard now. Its switch in Settings
         * can stay on after the phone has stopped the service for good.
         */
        @Volatile
        internal var isRunning = false
            private set

        /**
         * Whether a distracting app opened now would bring up the popup: the
         * guard is on and running, the user has listed apps, and the phone let
         * the latest popup through. Only then does "no popup" mean "no drift"
         * (ADR-0054).
         */
        fun isWatching(context: Context): Boolean =
            isRunning &&
                FocusGuardStore.isEnabled(context) &&
                FocusGuardStore.popupBlockedAt(context) == 0L &&
                FocusGuardStore.readPlan(context).packages.isNotEmpty()

        /**
         * Hyperfocus itself came to the front, so a nudge still pending was
         * blocked: the phone would now open it in here, over nothing.
         */
        internal fun onAppOpened(context: Context) {
            if (launches.gaveUpAny()) recordBlocked(context)
        }

        /** The latest nudge never appeared. A screen that just went off isn't the phone blocking it. */
        private fun recordBlocked(context: Context) {
            val nudge = launching ?: return
            val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (power?.isInteractive == false) return
            val now = System.currentTimeMillis()
            FocusGuardStore.setPopupBlockedAt(context, now)
            FocusGuardStore.enqueueUsage(context, UsageEvents.nudgeBlocked(nudge.blockId, nudge.observedPackage, now))
        }

        /** Intent flags for opening the nudge from a service context. */
        internal const val NUDGE_FLAGS = Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
    }
}
