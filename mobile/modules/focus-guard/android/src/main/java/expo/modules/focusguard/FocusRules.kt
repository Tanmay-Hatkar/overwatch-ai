package expo.modules.focusguard

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * One guarded block occurrence from the cached plan.
 *
 * Times are epoch milliseconds (UTC instants), so the evaluator never needs
 * a clock or a time zone. The same commitment id can appear twice (a daily
 * block spilling over from yesterday plus today's own occurrence), so an
 * occurrence is identified by [key] = (id, start), as ADR-0029 requires.
 */
data class GuardedBlock(
    val id: String,
    val text: String,
    val reminderPhrase: String?,
    val startMillis: Long,
    val endMillis: Long,
) {
    /** Stable identity of this occurrence: "<id>@<startMillis>". */
    val key: String get() = "$id@$startMillis"
}

/**
 * Everything the device needs to guard today and the coming days: the blocks and the
 * user's distracting Android packages (only `android_package` targets; web
 * domains belong to the browser extension).
 */
data class FocusPlan(
    val blocks: List<GuardedBlock>,
    val packages: Set<String>,
) {
    /** This plan plus [extra] (the running task timer's block), if any. */
    fun withBlock(extra: GuardedBlock?): FocusPlan = if (extra == null) this else copy(blocks = blocks + extra)

    /**
     * This plan without the blocks of tasks the user finished or dropped on a
     * notification (ADR-0045): the cached plan still lists them until the app
     * runs again. [closedOn] is task id -> the local day ("YYYY-MM-DD") it was
     * closed; blocks starting after that day stay, because a routine is due
     * again then. (No java.time: the service also runs on Android 7.)
     */
    fun withoutClosed(closedOn: Map<String, String>, zone: TimeZone): FocusPlan {
        if (closedOn.isEmpty()) return this
        val localDay = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }
        return copy(
            blocks = blocks.filter { block ->
                val closed = closedOn[block.id] ?: return@filter true
                localDay.format(Date(block.startMillis)) > closed
            },
        )
    }

    companion object {
        val EMPTY = FocusPlan(emptyList(), emptySet())
    }
}

/**
 * Deterministic focus rules — a Kotlin port of
 * backend/app/services/focus_rules.py (`active_block`, `target_matches`,
 * `is_distracting`), the reference contract in ADR-0029.
 *
 * Pure: no Android APIs, no I/O, no clock, no LLM. The caller passes the
 * instant to evaluate, so the same inputs always give the same answer and
 * the JVM unit tests can pin the behaviour exactly.
 */
object FocusRules {

    /**
     * The guarded block running at [atMillis], if any.
     *
     * A block covers [start, end): its first instant is guarded and the
     * instant it ends is free. With overlapping blocks the earliest start
     * wins, ties broken by id (same ordering as the Python reference).
     */
    fun activeBlock(atMillis: Long, blocks: List<GuardedBlock>): GuardedBlock? =
        blocks
            .filter { it.startMillis <= atMillis && atMillis < it.endMillis }
            .minWithOrNull(compareBy<GuardedBlock>({ it.startMillis }, { it.id }))

    /**
     * Whether an observed package is covered by an `android_package` target:
     * an exact match after trimming whitespace. "com.instagram.android" does
     * not cover "com.instagram.android.lite".
     */
    fun targetMatches(observedPackage: String, targetPackage: String): Boolean =
        observedPackage.trim() == targetPackage

    /**
     * Is [observedPackage] a distraction at [atMillis], given [plan]?
     *
     * True only when a guarded block is running AND one of the user's
     * targets covers the package. Outside guarded blocks nothing is a
     * distraction: Hyperfocus guards the plan, not the user's whole day.
     */
    fun isDistracting(observedPackage: String, atMillis: Long, plan: FocusPlan): Boolean =
        distractingBlock(observedPackage, atMillis, plan) != null

    /**
     * The block a distraction interrupts, or null when [observedPackage] is
     * not a distraction at [atMillis]. Same rule as [isDistracting], but
     * returns the block so the nudge can show its task and when it ends.
     */
    fun distractingBlock(observedPackage: String, atMillis: Long, plan: FocusPlan): GuardedBlock? {
        val block = activeBlock(atMillis, plan.blocks) ?: return null
        return if (plan.packages.any { targetMatches(observedPackage, it) }) block else null
    }
}
