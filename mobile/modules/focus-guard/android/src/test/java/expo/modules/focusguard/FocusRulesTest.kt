package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * Pins [FocusRules] to the reference evaluator, case for case: these tables
 * mirror backend/tests/unit/test_focus_rules.py (active_block,
 * target_matches for android_package, is_distracting). If one side
 * changes, the other side's table should change with it (ADR-0029).
 */
class FocusRulesTest {

    private fun ms(iso: String): Long = Instant.parse(iso).toEpochMilli()

    private val block = GuardedBlock(
        id = "b1",
        text = "Deep work",
        reminderPhrase = null,
        startMillis = ms("2026-11-30T14:00:00Z"),
        endMillis = ms("2026-11-30T15:30:00Z"),
    )

    private val plan = FocusPlan(blocks = listOf(block), packages = setOf("com.instagram.android"))
    private val inside = block.startMillis + 10 * 60_000L
    private val outside = block.endMillis + 10 * 60_000L

    // -- activeBlock --------------------------------------------------------

    @Test
    fun activeBlockBoundaries() {
        val cases = listOf(
            "2026-11-30T13:59:59Z" to false,
            "2026-11-30T14:00:00Z" to true, // start is guarded
            "2026-11-30T15:29:59Z" to true,
            "2026-11-30T15:30:00Z" to false, // end is free
            "2026-11-30T09:30:00-05:00" to true, // other zone, same instant
        )
        for ((at, running) in cases) {
            val instant = java.time.OffsetDateTime.parse(at).toInstant().toEpochMilli()
            assertEquals(at, running, FocusRules.activeBlock(instant, listOf(block)) != null)
        }
    }

    @Test
    fun activeBlockPrefersEarliestStartWhenOverlapping() {
        val later = block.copy(id = "b2", startMillis = block.startMillis + 30 * 60_000L)
        val at = block.startMillis + 45 * 60_000L
        assertEquals(block, FocusRules.activeBlock(at, listOf(later, block)))
    }

    @Test
    fun activeBlockBreaksStartTiesById() {
        val twin = block.copy(id = "a0")
        assertEquals(twin, FocusRules.activeBlock(inside, listOf(block, twin)))
    }

    @Test
    fun activeBlockIsNullWithNoBlocks() {
        assertNull(FocusRules.activeBlock(inside, emptyList()))
    }

    // -- targetMatches ------------------------------------------------------

    @Test
    fun targetMatchesExactPackageOnly() {
        assertTrue(FocusRules.targetMatches("com.instagram.android", "com.instagram.android"))
        assertTrue(FocusRules.targetMatches(" com.instagram.android ", "com.instagram.android"))
        assertFalse(FocusRules.targetMatches("com.instagram.android.lite", "com.instagram.android"))
        assertFalse(FocusRules.targetMatches("instagram.com", "com.instagram.android"))
    }

    // -- isDistracting ------------------------------------------------------

    @Test
    fun isDistractingTable() {
        data class Case(val observed: String, val at: Long, val plan: FocusPlan, val expected: Boolean)
        val cases = listOf(
            Case("com.instagram.android", inside, plan, true),
            Case("com.instagram.android", outside, plan, false),
            Case("com.android.chrome", inside, plan, false),
            Case("com.instagram.android", inside, plan.copy(packages = emptySet()), false),
            Case("com.instagram.android", inside, plan.copy(blocks = emptyList()), false),
            Case("com.instagram.android", block.endMillis, plan, false),
            Case("com.instagram.android", block.startMillis, plan, true),
        )
        for (c in cases) {
            assertEquals(c.toString(), c.expected, FocusRules.isDistracting(c.observed, c.at, c.plan))
        }
    }

    @Test
    fun isDistractingIsDeterministic() {
        val answers = (1..50).map { FocusRules.isDistracting("com.instagram.android", inside, plan) }.toSet()
        assertEquals(setOf(true), answers)
    }

    @Test
    fun distractingBlockReturnsTheRunningBlock() {
        assertEquals(block, FocusRules.distractingBlock("com.instagram.android", inside, plan))
        assertNull(FocusRules.distractingBlock("com.android.chrome", inside, plan))
    }

    @Test
    fun occurrencesOfTheSameBlockHaveDistinctKeys() {
        val tomorrow = block.copy(startMillis = block.startMillis + 86_400_000L, endMillis = block.endMillis + 86_400_000L)
        assertFalse(block.key == tomorrow.key)
    }
}
