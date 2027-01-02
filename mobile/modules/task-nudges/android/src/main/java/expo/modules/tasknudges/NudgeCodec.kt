package expo.modules.tasknudges

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset

/**
 * JSON in and out of the nudge store (ADR-0044). Pure (org.json only).
 *
 * Commitments arrive as the GET /commitments array, from JS or from the
 * background refresh. Malformed entries are skipped rather than failing the
 * whole list, so one odd row can't silence every nudge.
 */
object NudgeCodec {

    /** Parse a GET /commitments body into tasks; bad rows are skipped. */
    fun decodeItems(json: String?): List<TaskItem> = decodeItemsOrNull(json).orEmpty()

    /** One commitment as the server returned it; null when it isn't usable. */
    fun decodeOne(json: String): TaskItem? = decodeItem(runCatching { JSONObject(json) }.getOrNull())

    /** As [decodeItems], but null when there is no list or it isn't a JSON array. */
    fun decodeItemsOrNull(json: String?): List<TaskItem>? {
        if (json.isNullOrBlank()) return null
        val array = try {
            JSONArray(json)
        } catch (e: Exception) {
            return null
        }
        return (0 until array.length()).mapNotNull { i -> decodeItem(array.optJSONObject(i)) }
    }

    /**
     * The stored list with one commitment the server just returned put in,
     * replacing its older copy. The list is unchanged when that isn't usable.
     */
    fun upsert(listJson: String?, itemJson: String): String {
        val list = try {
            JSONArray(listJson ?: "[]")
        } catch (e: Exception) {
            JSONArray()
        }
        val item = runCatching { JSONObject(itemJson) }.getOrNull()
        val id = decodeItem(item)?.id ?: return list.toString()
        return without(list, id).put(item).toString()
    }

    /** The stored list without one commitment. */
    fun remove(listJson: String?, id: String): String? {
        val list = runCatching { JSONArray(listJson ?: return null) }.getOrNull() ?: return listJson
        return without(list, id).toString()
    }

    private fun without(list: JSONArray, id: String): JSONArray {
        val kept = JSONArray()
        for (i in 0 until list.length()) {
            val entry = list.optJSONObject(i)
            if (entry != null && entry.optString("id") != id) kept.put(entry)
        }
        return kept
    }

    private fun decodeItem(obj: JSONObject?): TaskItem? {
        obj ?: return null
        val id = obj.optString("id", "")
        val text = obj.optString("text", "")
        if (id.isEmpty() || text.isEmpty()) return null
        return TaskItem(
            id = id,
            text = text,
            status = obj.optString("status", "open"),
            dueAtMillis = timestamp(obj, "due_at"),
            durationMinutes = if (obj.isNull("duration_minutes")) null else obj.optInt("duration_minutes", 0).takeIf { it > 0 },
            recurrence = obj.optString("recurrence", "none"),
            reminderPhrase = if (obj.isNull("reminder_phrase")) null else obj.optString("reminder_phrase", "").ifBlank { null },
            leadMinutes = obj.optInt("reminder_lead_minutes", 0),
            mustDo = obj.optBoolean("must_do", false),
            createdAtMillis = timestamp(obj, "created_at"),
            updatedAtMillis = timestamp(obj, "updated_at"),
            dueOn = if (obj.isNull("due_on")) null else obj.optString("due_on", "").ifBlank { null },
            kind = obj.optString("kind", "todo"),
        )
    }

    private fun timestamp(obj: JSONObject, key: String): Long? =
        if (obj.isNull(key)) null else parseTimestamp(obj.optString(key, ""))

    /**
     * A backend timestamp in epoch millis. The API sends offset-bearing ISO
     * strings ("2026-07-09T14:30:00+00:00"); a naive one is read as UTC.
     */
    fun parseTimestamp(raw: String): Long? {
        if (raw.isBlank()) return null
        return runCatching { OffsetDateTime.parse(raw).toInstant().toEpochMilli() }
            .recoverCatching { Instant.parse(raw).toEpochMilli() }
            .recoverCatching { LocalDateTime.parse(raw).toInstant(ZoneOffset.UTC).toEpochMilli() }
            .getOrNull()
    }

    // -- Settings ---------------------------------------------------------------

    fun encodeSettings(settings: NudgeSettings): String =
        JSONObject().put("intensity", settings.intensity.wire).put("dailyBudget", settings.dailyBudget).toString()

    fun decodeSettings(json: String?): NudgeSettings {
        if (json.isNullOrBlank()) return NudgeSettings()
        return try {
            val obj = JSONObject(json)
            NudgeSettings(
                intensity = Intensity.fromWire(obj.optString("intensity", "")),
                dailyBudget = obj.optInt("dailyBudget", NudgeConstants.DEFAULT_DAILY_BUDGET).coerceIn(0, 10),
            )
        } catch (e: Exception) {
            NudgeSettings()
        }
    }

    // -- Maps ---------------------------------------------------------------

    fun encodeLongMap(map: Map<String, Long>): String = JSONObject(map as Map<*, *>).toString()

    fun decodeLongMap(json: String?): Map<String, Long> = decodeObject(json) { obj, key -> obj.optLong(key) }

    fun encodeStringMap(map: Map<String, String>): String = JSONObject(map as Map<*, *>).toString()

    fun decodeStringMap(json: String?): Map<String, String> = decodeObject(json) { obj, key -> obj.optString(key) }

    fun encodeDeferrals(map: Map<String, Deferral>): String {
        val obj = JSONObject()
        for ((id, deferral) in map) {
            obj.put(id, JSONObject().put("at", deferral.atMillis).put("dueAt", deferral.dueAtMillis ?: JSONObject.NULL))
        }
        return obj.toString()
    }

    fun decodeDeferrals(json: String?): Map<String, Deferral> = decodeObject(json) { obj, key ->
        val entry = obj.getJSONObject(key)
        Deferral(entry.getLong("at"), if (entry.isNull("dueAt")) null else entry.getLong("dueAt"))
    }

    private fun <T> decodeObject(json: String?, read: (JSONObject, String) -> T): Map<String, T> {
        if (json.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(json)
            obj.keys().asSequence().associateWith { read(obj, it) }
        } catch (e: Exception) {
            emptyMap()
        }
    }

    // -- Status writes ------------------------------------------------------------

    fun encodeOps(ops: List<StatusOp>): String {
        val array = JSONArray()
        ops.forEach { op ->
            array.put(
                JSONObject()
                    .put("id", op.commitmentId)
                    .put("status", op.status)
                    .put("occurrence", op.occurrenceMillis ?: JSONObject.NULL),
            )
        }
        return array.toString()
    }

    /** The queued writes; ones queued by an older app version have no occurrence. */
    fun decodeOps(json: String?): List<StatusOp> {
        if (json.isNullOrBlank()) return emptyList()
        return try {
            val array = JSONArray(json)
            (0 until array.length()).map { i ->
                val o = array.getJSONObject(i)
                StatusOp(
                    commitmentId = o.getString("id"),
                    status = o.getString("status"),
                    occurrenceMillis = if (o.isNull("occurrence")) null else o.getLong("occurrence"),
                )
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    /** The PATCH /commitments/{id} body for a queued write. */
    fun encodeStatusChange(op: StatusOp): String {
        val body = JSONObject().put("status", op.status)
        op.occurrenceMillis?.let { body.put("occurrence_due_at", Instant.ofEpochMilli(it).toString()) }
        return body.toString()
    }

    // -- Timer ---------------------------------------------------------------

    fun encodeTimer(timer: TimerState): String = JSONObject()
        .put("commitmentId", timer.commitmentId)
        .put("text", timer.text)
        .put("plannedMinutes", timer.plannedMinutes ?: JSONObject.NULL)
        .put("startedAt", timer.startedAtMillis)
        .put("accumulated", timer.accumulatedMillis)
        .put("runningSince", timer.runningSinceMillis ?: JSONObject.NULL)
        .put("pausedAt", timer.pausedAtMillis ?: JSONObject.NULL)
        .put("extraMinutes", timer.extraMinutes)
        .put("nextCheck", timer.nextCheckElapsedMillis)
        .put("confirmed", timer.confirmedElapsedMillis)
        .put("watched", timer.watched)
        .toString()

    fun decodeTimer(json: String?): TimerState? {
        if (json.isNullOrBlank()) return null
        return try {
            val obj = JSONObject(json)
            TimerState(
                commitmentId = obj.getString("commitmentId"),
                text = obj.optString("text", ""),
                plannedMinutes = if (obj.isNull("plannedMinutes")) null else obj.getInt("plannedMinutes"),
                startedAtMillis = obj.getLong("startedAt"),
                accumulatedMillis = obj.optLong("accumulated", 0L),
                runningSinceMillis = if (obj.isNull("runningSince")) null else obj.getLong("runningSince"),
                extraMinutes = obj.optInt("extraMinutes", 0),
                nextCheckElapsedMillis = obj.optLong("nextCheck", NudgeConstants.STILL_ON_IT_MINUTES * 60_000L),
                confirmedElapsedMillis = obj.optLong("confirmed", 0L),
                watched = obj.optBoolean("watched", false),
                pausedAtMillis = if (obj.isNull("runningSince")) obj.optLong("pausedAt", obj.getLong("startedAt")) else null,
            )
        } catch (e: Exception) {
            null
        }
    }

    fun encodeEnded(session: EndedSession): String = JSONObject()
        .put("commitmentId", session.commitmentId)
        .put("text", session.text)
        .put("counted", session.countedMillis ?: JSONObject.NULL)
        .put("drifts", session.drifts)
        .put("cameBack", session.cameBack)
        .put("watched", session.watched)
        .put("forgotten", session.forgotten)
        .put("endedAt", session.endedAtMillis)
        .put("done", session.done ?: JSONObject.NULL)
        .toString()

    fun decodeEnded(json: String?): EndedSession? {
        if (json.isNullOrBlank()) return null
        return try {
            val obj = JSONObject(json)
            EndedSession(
                commitmentId = obj.getString("commitmentId"),
                text = obj.optString("text", ""),
                countedMillis = if (obj.isNull("counted")) null else obj.getLong("counted"),
                drifts = obj.optInt("drifts", 0),
                cameBack = obj.optInt("cameBack", 0),
                watched = obj.optBoolean("watched", false),
                forgotten = obj.optBoolean("forgotten", false),
                endedAtMillis = obj.getLong("endedAt"),
                done = if (obj.isNull("done")) null else obj.getBoolean("done"),
            )
        } catch (e: Exception) {
            null
        }
    }

    /**
     * The running timer as the focus guard reads it (see
     * NudgeConstants.TIMER_BLOCK_PREFS): the same fields as a GET /focus/today
     * block, in epoch millis, and whether it counts up.
     */
    fun encodeGuardBlock(timer: TimerState, startMillis: Long, endMillis: Long): String = JSONObject()
        .put("id", timer.commitmentId)
        .put("text", timer.text)
        .put("startMillis", startMillis)
        .put("endMillis", endMillis)
        .put("countUp", !timer.isCountdown)
        .toString()
}
