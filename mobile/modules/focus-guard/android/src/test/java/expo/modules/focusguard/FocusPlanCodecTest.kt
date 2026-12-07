package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Test

class FocusPlanCodecTest {

    @Test
    fun decodesThePlanFocusGuardJsSends() {
        val json = """
            {"blocks":[{"id":"b1","text":"Interview prep","reminderPhrase":"You said you'd start interview prep at 2:30",
              "startMillis":1000,"endMillis":2000}],
             "packages":["com.instagram.android"," com.reddit.frontpage "]}
        """.trimIndent()
        val plan = FocusPlanCodec.decode(json)
        assertEquals(
            listOf(GuardedBlock("b1", "Interview prep", "You said you'd start interview prep at 2:30", 1000, 2000)),
            plan.blocks,
        )
        assertEquals(setOf("com.instagram.android", "com.reddit.frontpage"), plan.packages)
    }

    @Test
    fun roundTrips() {
        val plan = FocusPlan(
            listOf(GuardedBlock("b1", "Deep work", null, 1000, 2000)),
            setOf("com.instagram.android"),
        )
        assertEquals(plan, FocusPlanCodec.decode(FocusPlanCodec.encode(plan)))
    }

    @Test
    fun skipsMalformedBlocks() {
        val json = """{"blocks":[{"id":"","startMillis":1,"endMillis":2},{"id":"b","startMillis":5,"endMillis":5},
            {"id":"ok","text":"t","reminderPhrase":"","startMillis":1,"endMillis":2}],"packages":[""]}"""
        val plan = FocusPlanCodec.decode(json)
        assertEquals(listOf(GuardedBlock("ok", "t", null, 1, 2)), plan.blocks)
        assertEquals(emptySet<String>(), plan.packages)
    }

    @Test
    fun unreadableInputIsAnEmptyPlan() {
        assertEquals(FocusPlan.EMPTY, FocusPlanCodec.decode(null))
        assertEquals(FocusPlan.EMPTY, FocusPlanCodec.decode(""))
        assertEquals(FocusPlan.EMPTY, FocusPlanCodec.decode("not json"))
    }
}
