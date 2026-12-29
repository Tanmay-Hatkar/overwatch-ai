package expo.modules.focusguard

/**
 * Follows a nudge from "asked Android to open it" to "its screen appeared",
 * so one that never appeared is not recorded as shown (ADR-0047). Some
 * phones (Xiaomi) silently hold a background app's screen back and open it
 * later, inside Hyperfocus; by then its launch is no longer pending and
 * [NudgeActivity] closes it.
 *
 * Pure and in memory, so a launch from before the process restarted is never
 * pending. Used on the main thread only.
 */
class NudgeLaunchTracker {

    private data class Launch(val token: Long, val key: String, val atMillis: Long)

    private var last: Launch? = null
    private var pendingToken: Long? = null

    /**
     * Start a launch for the block occurrence [key] at [nowMillis] (elapsed
     * time), replacing any pending one.
     *
     * @return its token, or null when this block's popup was launched less
     *   than [FocusConstants.LAUNCH_DEBOUNCE_MS] ago
     */
    fun begin(key: String, nowMillis: Long): Long? {
        val previous = last
        if (previous?.key == key && nowMillis - previous.atMillis < FocusConstants.LAUNCH_DEBOUNCE_MS) return null
        // Tokens are never reused, even across process restarts.
        val token = maxOf(nowMillis, (previous?.token ?: 0L) + 1)
        last = Launch(token, key, nowMillis)
        pendingToken = token
        return token
    }

    /** Whether [token]'s popup may still appear. */
    fun isPending(token: Long): Boolean = pendingToken == token

    /** [token]'s popup is on screen. False when it came too late and must close. */
    fun appeared(token: Long): Boolean = settle(token)

    /** Stop waiting for [token]'s popup. True when it never appeared. */
    fun gaveUp(token: Long): Boolean = settle(token)

    /** Stop waiting for any pending popup. True when there was one. */
    fun gaveUpAny(): Boolean = pendingToken?.let { settle(it) } ?: false

    private fun settle(token: Long): Boolean {
        if (pendingToken != token) return false
        pendingToken = null
        return true
    }
}
