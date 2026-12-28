package expo.modules.focusguard

import org.junit.Assert.assertEquals
import org.junit.Test

/** What the popup says, per the second-round design of the nudge (ADR-0034). */
class NudgeContentTest {

    private val until = "You planned this until 5:00 PM"

    private fun content(id: String = "b1", text: String = "Interview prep", phrase: String? = "You said you'd start at 2:30") =
        NudgeContent.of(id, text, phrase, until, "Focus block")

    @Test
    fun aRealBlockShowsItsTaskAndWhenItEnds() {
        assertEquals(NudgeContent("Interview prep", until), content())
        assertEquals(NudgeContent("Interview prep", until), content(phrase = null))
    }

    @Test
    fun theGuardTestSaysItIsATest() {
        val phrase = "This is a test: the guard works."
        assertEquals(NudgeContent("Guard test", phrase), content("guard-test-1", "Guard test", phrase))
    }

    @Test
    fun aBlockWithoutTextStillHasAHeadline() {
        assertEquals(NudgeContent("Focus block", until), content(text = "  "))
    }
}
