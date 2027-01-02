package expo.modules.focusguard

/**
 * What the user chose on the nudge. [wire] is the exact `outcome` value
 * POST /focus/events accepts (ADR-0029) — nothing else is ever sent.
 */
enum class FocusOutcome(val wire: String) {
    WENT_BACK("went_back"),
    MOVED("moved"),
    SNOOZED("snoozed"),
    DISMISSED("dismissed"),
    ;

    companion object {
        fun fromWire(value: String?): FocusOutcome? = entries.firstOrNull { it.wire == value }
    }
}

/**
 * Per-occurrence nudge memory: whether the one snooze was used, and until
 * when nudges stay quiet.
 */
data class NudgeState(
    val snoozeUsed: Boolean = false,
    val quietUntilMillis: Long = 0L,
)

/**
 * When to show the nudge again after the user answered it — pure, so the
 * JVM tests pin it alongside [FocusRules].
 *
 * Without this, the service would re-open the nudge the instant it closed
 * (the distracting app is back in front). The rules:
 *  - a nudge that appeared quiets the block for [FocusConstants.LAUNCH_DEBOUNCE_MS]
 *    so a burst of window events opens one screen, not several (until it
 *    appears, [NudgeLaunchTracker] does that);
 *  - "Go back" or a dismissal re-arms after [FocusConstants.REARM_MS];
 *  - "Take 5 minutes" quiets for [FocusConstants.SNOOZE_MS] and can be used once per
 *    occurrence;
 *  - "Move it" quiets the rest of this occurrence (the block is moving, and
 *    the next plan sync brings its new time). A running session has no
 *    "Move it".
 */
object NudgePolicy {

    /**
     * The block to nudge about when [observedPackage] comes to the
     * foreground at [nowMillis], or null to stay silent.
     *
     * Silent when the guard is switched off, when the window is this app's
     * own (the nudge itself, or Hyperfocus), when [FocusRules] says the
     * package is not a distraction right now, or when the block is still in
     * a quiet window from an earlier answer.
     */
    fun blockToNudge(
        observedPackage: String,
        ownPackage: String,
        enabled: Boolean,
        plan: FocusPlan,
        nowMillis: Long,
        stateOf: (String) -> NudgeState?,
    ): GuardedBlock? {
        if (!enabled || observedPackage == ownPackage) return null
        val block = FocusRules.distractingBlock(observedPackage, nowMillis, plan) ?: return null
        return if (shouldNudge(stateOf(block.key), nowMillis)) block else null
    }

    /** Should a distraction at [nowMillis] open the nudge, given [state]? */
    fun shouldNudge(state: NudgeState?, nowMillis: Long): Boolean =
        state == null || nowMillis >= state.quietUntilMillis

    /** Whether the "Take 5 minutes" button is offered: once per occurrence. */
    fun canSnooze(state: NudgeState?): Boolean = state?.snoozeUsed != true

    /** State right after the nudge screen appeared at [nowMillis]. */
    fun afterShown(state: NudgeState?, nowMillis: Long): NudgeState {
        val current = state ?: NudgeState()
        return current.copy(quietUntilMillis = nowMillis + FocusConstants.LAUNCH_DEBOUNCE_MS)
    }

    /** State after the user chose [outcome] at [nowMillis] for [block]. */
    fun afterOutcome(
        state: NudgeState?,
        outcome: FocusOutcome,
        nowMillis: Long,
        block: GuardedBlock,
    ): NudgeState {
        val current = state ?: NudgeState()
        return when (outcome) {
            FocusOutcome.WENT_BACK, FocusOutcome.DISMISSED ->
                current.copy(quietUntilMillis = nowMillis + FocusConstants.REARM_MS)
            FocusOutcome.SNOOZED ->
                current.copy(snoozeUsed = true, quietUntilMillis = nowMillis + FocusConstants.SNOOZE_MS)
            FocusOutcome.MOVED ->
                current.copy(quietUntilMillis = maxOf(block.endMillis, nowMillis))
        }
    }
}
