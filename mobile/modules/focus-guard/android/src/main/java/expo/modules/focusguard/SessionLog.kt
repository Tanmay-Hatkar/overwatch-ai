package expo.modules.focusguard

/**
 * How one focus session went (ADR-0054): [drifts] counts the popups that
 * appeared, [cameBack] how often Go back was chosen on one. A popup that was
 * dismissed, ignored or answered with Take 5 minutes is a drift only.
 *
 * @property key the session's block, see [GuardedBlock.key].
 */
data class SessionLog(val key: String, val drifts: Int = 0, val cameBack: Int = 0) {
    fun drifted() = copy(drifts = drifts + 1)
    fun returned() = copy(cameBack = cameBack + 1)
}
