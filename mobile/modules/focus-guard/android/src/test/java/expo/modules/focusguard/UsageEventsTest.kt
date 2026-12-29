package expo.modules.focusguard

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UsageEventsTest {

    @Test
    fun distractionNamesThePackageAndBlock() {
        val e = UsageEvents.distraction("com.instagram.android", "b1", nudged = true, atMillis = 1000)
        assertEquals("distraction_detected", e.getString("type"))
        assertEquals(1000L, e.getLong("at"))
        val p = e.getJSONObject("properties")
        assertEquals("com.instagram.android", p.getString("package"))
        assertEquals("b1", p.getString("block_id"))
        assertEquals(true, p.getBoolean("nudged"))
    }

    @Test
    fun aBlockedNudgeIsItsOwnEventNotAShownOne() {
        val e = UsageEvents.nudgeBlocked("b1", "com.instagram.android", 1000)
        assertEquals("nudge_blocked", e.getString("type"))
        assertEquals("b1", e.getJSONObject("properties").getString("block_id"))
        assertEquals("com.instagram.android", e.getJSONObject("properties").getString("package"))
        assertTrue(UsageEvents.isGuardTest(UsageEvents.nudgeBlocked("guard-test-1", "com.x", 1)))
    }

    @Test
    fun nudgeResponseMeasuresTimeToRespond() {
        val e = UsageEvents.nudgeResponse("b1", "com.x", "went_back", shownAtMillis = 1000, atMillis = 3500)
        val p = e.getJSONObject("properties")
        assertEquals("went_back", p.getString("response"))
        assertEquals(2500L, p.getLong("response_ms"))
        assertEquals("com.x", p.getString("package"))
    }

    @Test
    fun nudgeResponseWithoutShownTimeOrPackageLeavesThemOut() {
        val p = UsageEvents.nudgeResponse("b1", null, "ignored", shownAtMillis = 0, atMillis = 3500)
            .getJSONObject("properties")
        assertFalse(p.has("response_ms"))
        assertFalse(p.has("package"))
    }

    @Test
    fun nativeErrorIsShortAndNamesTheOperation() {
        val e = UsageEvents.nativeError("setPlan", IllegalStateException("x".repeat(2000)), 5)
        val p = e.getJSONObject("properties")
        assertEquals("focus_guard", p.getString("module"))
        assertEquals("setPlan", p.getString("operation"))
        assertEquals(500, p.getString("message").length)
    }

    @Test
    fun guardTestEntriesAreRecognised() {
        val id = "guard-test-1000"
        assertTrue(UsageEvents.isGuardTest(UsageEvents.distraction("com.x", id, true, 1)))
        assertTrue(UsageEvents.isGuardTest(UsageEvents.nudgeShown(id, "com.x", true, 1)))
        assertTrue(UsageEvents.isGuardTest(UsageEvents.nudgeResponse(id, "com.x", "went_back", 1, 2)))
        assertFalse(UsageEvents.isGuardTest(UsageEvents.nudgeShown("b1", "com.x", true, 1)))
        assertFalse(UsageEvents.isGuardTest(UsageEvents.nativeError("setPlan", IllegalStateException("x"), 1)))
    }

    @Test
    fun appendKeepsTheNewestEntries() {
        var queue: String? = null
        for (i in 1..5L) queue = UsageEvents.append(queue, UsageEvents.distraction("p", "b", false, i), max = 3)
        val arr = JSONArray(queue)
        assertEquals(3, arr.length())
        assertEquals(listOf(3L, 4L, 5L), (0 until arr.length()).map { arr.getJSONObject(it).getLong("at") })
    }

    @Test
    fun appendReplacesACorruptQueue() {
        val queue = UsageEvents.append("{not json", UsageEvents.distraction("p", "b", false, 1), max = 3)
        assertEquals(1, JSONArray(queue).length())
    }
}
