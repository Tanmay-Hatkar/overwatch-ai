package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Test

/** What the popup says, for a planned block (ADR-0034) and a running session (ADR-0054). */
class NudgeContentTest {

    private val until = "You planned this until 5:00 PM"
    private val min = 60_000L

    private fun block(id: String = "b1", text: String = "Interview prep", phrase: String? = "You said you'd start at 2:30") =
        GuardedBlock(id, text, phrase, 0L, 30 * min)

    private fun planned(block: GuardedBlock) = NudgeContent.planned(block, until, "Focus block")

    @Test
    fun aRealBlockShowsItsTaskAndWhenItEnds() {
        assertEquals(NudgeContent("Interview prep", until), planned(block()))
        assertEquals(NudgeContent("Interview prep", until), planned(block(phrase = null)))
    }

    @Test
    fun theGuardTestSaysItIsATest() {
        val phrase = "This is a test: the guard works."
        assertEquals(NudgeContent("Guard test", phrase), planned(block("guard-test-1", "Guard test", phrase)))
    }

    @Test
    fun aBlockWithoutTextStillHasAHeadline() {
        assertEquals(NudgeContent("Focus block", until), planned(block(text = "  ")))
    }

    @Test
    fun aSessionSaysTheExactWordsBack() {
        val content = NudgeContent.session(block(text = "finish 3 job applications").copy(session = true), "20 minutes left.", "Focus block")
        assertEquals(NudgeContent("finish 3 job applications", "20 minutes left.", saidByUser = true), content)
    }

    @Test
    fun minutesLeftRoundUpAndNeverReachZero() {
        assertEquals(30, NudgeContent.minutesLeft(block(), 0L))
        assertEquals(20, NudgeContent.minutesLeft(block(), 10 * min + 1))
        assertEquals(1, NudgeContent.minutesLeft(block(), 30 * min - 1))
        assertEquals(1, NudgeContent.minutesLeft(block(), 31 * min))
    }
}
