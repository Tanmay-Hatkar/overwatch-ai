package expo.modules.focusguard

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A popup counts as shown only once its screen really appeared (ADR-0047). */
class NudgeLaunchTrackerTest {

    private val now = 50_000L
    private val launches = NudgeLaunchTracker()

    @Test
    fun aPopupThatAppearsIsShownOnce() {
        val token = launches.begin("block", now)!!
        assertTrue(launches.isPending(token))
        assertTrue(launches.appeared(token))
        assertFalse(launches.appeared(token))
        assertFalse("a shown popup is not blocked", launches.gaveUp(token))
    }

    @Test
    fun aPopupThePhoneBlockedCannotAppearLater() {
        val token = launches.begin("block", now)!!
        assertTrue(launches.gaveUp(token))
        assertFalse(launches.isPending(token))
        assertFalse(launches.appeared(token))
        assertFalse("blocked is recorded once", launches.gaveUp(token))
    }

    @Test
    fun aBurstOfEventsLaunchesOnePopupAndABlockedOneIsRetriedLater() {
        val token = launches.begin("block", now)!!
        assertNull(launches.begin("block", now + 1))
        launches.gaveUp(token)
        assertNull(launches.begin("block", now + FocusConstants.LAUNCH_DEBOUNCE_MS - 1))
        assertNotNull(launches.begin("block", now + FocusConstants.LAUNCH_DEBOUNCE_MS))
    }

    @Test
    fun aGuardTestStartedRightAfterABlockedPopupIsTriedAtOnce() {
        val old = launches.begin("block", now)!!
        val test = launches.begin("guard-test-1", now + 1)!!
        assertFalse("only the newest launch may still appear", launches.appeared(old))
        assertFalse(launches.gaveUp(old))
        assertTrue(launches.appeared(test))
    }

    @Test
    fun openingHyperfocusGivesUpOnWhateverIsStillPending() {
        assertFalse(launches.gaveUpAny())
        val token = launches.begin("block", now)!!
        assertTrue(launches.gaveUpAny())
        assertFalse(launches.appeared(token))
        assertFalse(launches.gaveUpAny())
    }

    @Test
    fun anUnknownLaunchNeverAppears() {
        // A popup the phone held back can come from before the app's process restarted.
        assertFalse(launches.isPending(0L))
        assertFalse(launches.appeared(1L))
    }
}
