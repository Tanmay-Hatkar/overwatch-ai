package expo.modules.tasknudges

/**
 * Which commitments list is the newest, by when its fetch started (ADR-0044).
 *
 * The app and [NudgeSyncWorker] fetch on their own, so responses can arrive
 * out of order. Each fetch takes a number as it starts, and a list is used
 * only if none that started later has been. In memory: a fetch never outlives
 * the process. Pure.
 */
class FetchOrder {

    private var started = 0L
    private var applied = 0L

    /** A fetch is starting: its number, for [apply]. */
    @Synchronized
    fun start(): Long = ++started

    /** Whether to use the list fetched as [order]; false when a later fetch's list was already used. */
    @Synchronized
    fun apply(order: Long): Boolean {
        if (order <= applied) return false
        applied = order
        return true
    }

    /** Refuse every fetch already started (sign-out). */
    @Synchronized
    fun dropStarted() {
        applied = started
    }
}
