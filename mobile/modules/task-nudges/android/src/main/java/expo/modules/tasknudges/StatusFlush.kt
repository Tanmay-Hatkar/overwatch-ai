package expo.modules.tasknudges

/**
 * Sends the queued Done / Drop writes, one flush at a time (ADR-0044).
 *
 * The server rolls a routine forward on every Done, so a write sent twice
 * skips a day. The lock is held from reading the queue until each sent write
 * is removed, so an overlapping run finds it gone. Pure: the caller supplies
 * the queue and the network call.
 */
object StatusFlush {

    /** SENT also covers a task that no longer exists: there is nothing left to write. */
    enum class Outcome { SENT, SIGNED_OUT, FAILED }

    /**
     * Send every queued write that is still queued when its turn comes.
     *
     * Args:
     *   read: the queue now, as (commitment id, status) pairs.
     *   send: write one status to the server.
     *   remove: drop one sent write from the queue.
     *
     * Returns:
     *   False if any write must be retried. A signed-out answer keeps the
     *   queue for the next sign-in instead.
     */
    @Synchronized
    fun run(
        read: () -> List<Pair<String, String>>,
        send: (String, String) -> Outcome,
        remove: (Pair<String, String>) -> Unit,
    ): Boolean {
        var ok = true
        for (op in read()) {
            if (op !in read()) continue
            when (send(op.first, op.second)) {
                Outcome.SENT -> remove(op)
                Outcome.SIGNED_OUT -> return true
                Outcome.FAILED -> ok = false
            }
        }
        return ok
    }
}
