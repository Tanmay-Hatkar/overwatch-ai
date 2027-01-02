package expo.modules.tasknudges

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NudgeCopyAndCodecTest {

    private val item = TaskItem("c1", "Edit the video", "open", null, 90, "none", null, 0, true, null, null)

    @Test
    fun `durations read like a person says them`() {
        assertEquals("45 min", NudgeCopy.duration(45))
        assertEquals("2 hr", NudgeCopy.duration(120))
        assertEquals("1 hr 30 min", NudgeCopy.duration(90))
        assertEquals("Edit the video · 1 hr 30 min", NudgeCopy.title(item))
    }

    @Test
    fun `the last ladder step is always the last call, and wording rotates by day`() {
        val last = NudgeCopy.ladder(item, Intensity.NORMAL, step = 2, total = 3, dayIndex = 0)
        assertTrue(last, last.startsWith("Last call"))
        val monday = NudgeCopy.ladder(item, Intensity.NORMAL, 0, 5, dayIndex = 0)
        val tuesday = NudgeCopy.ladder(item, Intensity.NORMAL, 0, 5, dayIndex = 1)
        assertTrue(monday != tuesday)
        assertTrue(monday.contains("Edit the video"))
    }

    @Test
    fun `the stop question offers to drop a one-off, never a routine`() {
        assertTrue(NudgeCopy.stopBody(item).contains("drop it"))
        for (recurrence in listOf("daily", "weekly")) {
            assertFalse(NudgeCopy.stopBody(item.copy(recurrence = recurrence)).contains("drop"))
        }
    }

    @Test
    fun `every intensity has copy for every step its ladder can have`() {
        for (intensity in Intensity.entries) {
            for (total in 1..8) {
                for (step in 0 until total) {
                    assertTrue(NudgeCopy.ladder(item, intensity, step, total, 3).contains("Edit the video"))
                }
            }
        }
    }

    @Test
    fun `commitments decode from the API shape, skipping bad rows`() {
        val json = """[
          {"id":"a","text":"One","status":"open","due_at":"2026-12-21T14:30:00+00:00","duration_minutes":30,
           "recurrence":"daily","reminder_phrase":"You said...","reminder_lead_minutes":5,"must_do":true,
           "created_at":"2026-12-20T10:00:00.123456+00:00","updated_at":"2026-12-20T10:00:00Z"},
          {"id":"","text":"no id"},
          {"id":"b","text":"Two","due_at":null,"duration_minutes":null,"reminder_phrase":null}
        ]"""
        val items = NudgeCodec.decodeItems(json)
        assertEquals(listOf("a", "b"), items.map { it.id })
        val a = items[0]
        assertEquals(1_797_863_400_000L, a.dueAtMillis)
        assertEquals(30, a.durationMinutes)
        assertTrue(a.mustDo && a.isRecurring)
        assertEquals(5, a.leadMinutes)
        assertNull(items[1].dueAtMillis)
        assertNull(items[1].durationMinutes)
        assertEquals(emptyList<TaskItem>(), NudgeCodec.decodeItems("not json"))
        assertNull(NudgeCodec.decodeItemsOrNull("not json"))
        assertNull(NudgeCodec.decodeItemsOrNull(null))
        assertEquals(emptyList<TaskItem>(), NudgeCodec.decodeItemsOrNull("[]"))
    }

    @Test
    fun `a follow-up's day is read, and null or missing is no day (ADR-0049)`() {
        val json = """[{"id":"f","text":"Follow up","due_at":null,"due_on":"2027-01-01"},
          {"id":"a","text":"Null day","due_on":null},{"id":"b","text":"No day"}]"""
        assertEquals(listOf("2027-01-01", null, null), NudgeCodec.decodeItems(json).map { it.dueOn })
        assertEquals(listOf(true, false, false), NudgeCodec.decodeItems(json).map { it.isDayTask })
    }

    @Test
    fun `a naive timestamp is read as UTC`() {
        assertEquals(1_797_863_400_000L, NudgeCodec.parseTimestamp("2026-12-21T14:30:00"))
    }

    @Test
    fun `settings and the timer survive a round trip`() {
        val settings = NudgeSettings(Intensity.UNHINGED, 2)
        assertEquals(settings, NudgeCodec.decodeSettings(NudgeCodec.encodeSettings(settings)))
        assertEquals(NudgeSettings(), NudgeCodec.decodeSettings("garbage"))
        val timer = TimerState("c1", "Build", 180, 1_000L, 500L, null, 30, 9_000L, 400L, watched = true, pausedAtMillis = 1_500L)
        assertEquals(timer, NudgeCodec.decodeTimer(NudgeCodec.encodeTimer(timer)))
        val countUp = TimerState("c2", "Read", null, 1_000L)
        assertEquals(countUp, NudgeCodec.decodeTimer(NudgeCodec.encodeTimer(countUp)))
        val oldPause = """{"commitmentId":"c1","text":"Build","plannedMinutes":25,"startedAt":1000,"runningSince":null}"""
        assertEquals(1_000L, NudgeCodec.decodeTimer(oldPause)?.pausedAtMillis)
    }

    @Test
    fun `a Later answer survives a round trip with the time the task had`() {
        val deferrals = mapOf("timed" to Deferral(5_000L, 1_000L), "untimed" to Deferral(6_000L, null))
        assertEquals(deferrals, NudgeCodec.decodeDeferrals(NudgeCodec.encodeDeferrals(deferrals)))
        assertEquals(emptyMap<String, Deferral>(), NudgeCodec.decodeDeferrals("garbage"))
    }

    @Test
    fun `a running countdown says when it ends, which stays true after more time`() {
        val zone = java.time.ZoneId.of("America/Toronto")
        val end = java.time.LocalDateTime.of(2026, 12, 21, 9, 48).atZone(zone).toInstant().toEpochMilli()
        // Newer JDKs put a narrow no-break space before AM; compare it as a plain space.
        val text = NudgeCopy.countdownBody(end, zone, false, java.util.Locale.US).replace('\u202F', ' ')
        assertEquals("Until 9:48 AM · tap Done when you finish", text)
        val late = java.time.LocalDateTime.of(2026, 12, 21, 21, 48).atZone(zone).toInstant().toEpochMilli()
        assertEquals("Until 21:48 · tap Done when you finish", NudgeCopy.countdownBody(late, zone, true, java.util.Locale.US))
    }

    @Test
    fun `an item just saved joins the stored list, replacing its older copy`() {
        fun row(id: String, text: String) = """{"id":"$id","text":"$text","kind":"alarm","due_at":"2027-01-04T13:00:00+00:00"}"""
        val list = NudgeCodec.upsert("[${row("a", "Old")},${row("b", "Other")}]", row("a", "New"))
        assertEquals(listOf("Other", "New"), NudgeCodec.decodeItems(list).map { it.text })
        assertEquals(true, NudgeCodec.decodeItems(list).all { it.isAlarm })
        assertEquals(listOf("a"), NudgeCodec.decodeItems(NudgeCodec.upsert(null, row("a", "First"))).map { it.id })
        assertEquals(2, NudgeCodec.decodeItems(NudgeCodec.upsert(list, "nope")).size)
        assertEquals(listOf("b"), NudgeCodec.decodeItems(NudgeCodec.remove(list, "a")).map { it.id })
        assertEquals(null, NudgeCodec.remove(null, "a"))
    }

    @Test
    fun `an alarm with no time is an ordinary task`() {
        val item = NudgeCodec.decodeItems("""[{"id":"a","text":"Alarm","kind":"alarm","due_at":null}]""").single()
        assertEquals(false, item.isAlarm)
    }

    @Test
    fun `queued writes survive a restart, with and without an occurrence`() {
        val ops = listOf(StatusOp("a", "done", 1_798_000_000_123L), StatusOp("b", "abandoned"))
        assertEquals(ops, NudgeCodec.decodeOps(NudgeCodec.encodeOps(ops)))
        assertEquals(listOf(StatusOp("old", "done")), NudgeCodec.decodeOps("""[{"id":"old","status":"done"}]"""))
        assertEquals(emptyList<StatusOp>(), NudgeCodec.decodeOps("not json"))
    }

    @Test
    fun `a Done sends the time it finished, and a Drop only its status`() {
        val done = JSONObject(NudgeCodec.encodeStatusChange(StatusOp("a", "done", 0L)))
        assertEquals("1970-01-01T00:00:00Z", done.getString("occurrence_due_at"))
        assertEquals("""{"status":"abandoned"}""", NudgeCodec.encodeStatusChange(StatusOp("b", "abandoned")))
    }
}
