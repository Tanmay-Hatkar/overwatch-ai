package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NudgePolicyTest {

    private val start = 1_000_000_000L
    private val block = GuardedBlock("b1", "Interview prep", "You said you'd start interview prep at 2:30", start, start + 3_600_000L)
    private val plan = FocusPlan(listOf(block), setOf("com.instagram.android"))
    private val now = start + 60_000L

    private fun decide(
        observed: String = "com.instagram.android",
        enabled: Boolean = true,
        state: NudgeState? = null,
        at: Long = now,
    ) = NudgePolicy.blockToNudge(observed, "com.tanmayhatkar.hyperfocus", enabled, plan, at) { state }

    @Test
    fun nudgesForADistractionInsideABlock() {
        assertEquals(block, decide())
    }

    @Test
    fun silentWhenTheGuardIsOff() {
        assertNull(decide(enabled = false))
    }

    @Test
    fun silentForOwnWindows() {
        val ownPlan = plan.copy(packages = setOf("com.tanmayhatkar.hyperfocus"))
        assertNull(NudgePolicy.blockToNudge("com.tanmayhatkar.hyperfocus", "com.tanmayhatkar.hyperfocus", true, ownPlan, now) { null })
    }

    @Test
    fun silentForNonTargetsAndOutsideBlocks() {
        assertNull(decide(observed = "com.android.chrome"))
        assertNull(decide(at = block.endMillis))
    }

    @Test
    fun silentDuringAQuietWindow() {
        assertNull(decide(state = NudgeState(quietUntilMillis = now + 1)))
        assertEquals(block, decide(state = NudgeState(quietUntilMillis = now)))
    }

    @Test
    fun launchDebouncesABurstOfEvents() {
        val s = NudgePolicy.afterLaunch(null, now)
        assertFalse(NudgePolicy.shouldNudge(s, now + FocusConstants.LAUNCH_DEBOUNCE_MS - 1))
        assertTrue(NudgePolicy.shouldNudge(s, now + FocusConstants.LAUNCH_DEBOUNCE_MS))
    }

    @Test
    fun wentBackAndDismissedReArmAfterTheRearmWindow() {
        for (outcome in listOf(FocusOutcome.WENT_BACK, FocusOutcome.DISMISSED)) {
            val s = NudgePolicy.afterOutcome(null, outcome, now, block)
            assertFalse(NudgePolicy.shouldNudge(s, now + FocusConstants.REARM_MS - 1))
            assertTrue(NudgePolicy.shouldNudge(s, now + FocusConstants.REARM_MS))
            assertTrue(NudgePolicy.canSnooze(s))
        }
    }

    @Test
    fun snoozeQuietsFiveMinutesAndOnlyOnce() {
        assertTrue(NudgePolicy.canSnooze(null))
        val s = NudgePolicy.afterOutcome(null, FocusOutcome.SNOOZED, now, block)
        assertEquals(5 * 60_000L, FocusConstants.SNOOZE_MS)
        assertFalse(NudgePolicy.shouldNudge(s, now + FocusConstants.SNOOZE_MS - 1))
        assertTrue(NudgePolicy.shouldNudge(s, now + FocusConstants.SNOOZE_MS))
        assertFalse(NudgePolicy.canSnooze(s))
        // A later launch or answer keeps the snooze spent.
        assertFalse(NudgePolicy.canSnooze(NudgePolicy.afterLaunch(s, now)))
        assertFalse(NudgePolicy.canSnooze(NudgePolicy.afterOutcome(s, FocusOutcome.WENT_BACK, now, block)))
    }

    @Test
    fun movedQuietsTheRestOfTheOccurrence() {
        val s = NudgePolicy.afterOutcome(null, FocusOutcome.MOVED, now, block)
        assertFalse(NudgePolicy.shouldNudge(s, block.endMillis - 1))
        assertEquals(block.endMillis, s.quietUntilMillis)
    }

    @Test
    fun outcomeWireValuesMatchTheApi() {
        assertEquals(
            listOf("went_back", "moved", "snoozed", "dismissed"),
            FocusOutcome.entries.map { it.wire },
        )
        assertEquals(FocusOutcome.SNOOZED, FocusOutcome.fromWire("snoozed"))
        assertNull(FocusOutcome.fromWire("opened_instagram"))
    }
}
