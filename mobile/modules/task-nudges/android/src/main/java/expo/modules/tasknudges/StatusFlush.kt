package expo.modules.tasknudges

/**
 * Sends the queued Done / Drop writes, one flush at a time (ADR-0044).
 *
 * The server rolls a routine forward on every Done, so a write sent twice
 * could skip a day. A Done names its occurrence so the server ignores a second
 * one (ADR-0052); this keeps a second one from being sent at all when runs
 * overlap. The lock is held from reading the queue until each sent write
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
     *   read: the queue now.
     *   send: send one write to the server.
     *   remove: drop one sent write from the queue.
     *
     * Returns:
     *   False if any write must be retried. A signed-out answer keeps the
     *   queue for the next sign-in instead.
     */
    @Synchronized
    fun run(
        read: () -> List<StatusOp>,
        send: (StatusOp) -> Outcome,
        remove: (StatusOp) -> Unit,
    ): Boolean {
        var ok = true
        for (op in read()) {
            if (op !in read()) continue
            when (send(op)) {
                Outcome.SENT -> remove(op)
                Outcome.SIGNED_OUT -> return true
                Outcome.FAILED -> ok = false
            }
        }
        return ok
    }
}
