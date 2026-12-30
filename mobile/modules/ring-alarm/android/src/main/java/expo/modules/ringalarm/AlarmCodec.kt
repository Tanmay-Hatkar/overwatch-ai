package expo.modules.ringalarm

import org.json.JSONArray
import org.json.JSONObject

/** An alarm ringing now: which one, its time when it rang, and since when. */
data class RingingAlarm(val id: String, val dueAtMillis: Long, val sinceMillis: Long)

/**
 * What happened to an alarm ([RingConstants].EVENT_*), kept until the server
 * can be told. [occurrenceMillis] is the alarm's own time the ring was for.
 */
data class AlarmEvent(val id: String, val event: String, val atMillis: Long, val occurrenceMillis: Long, val lateMillis: Long)

/** JSON in and out of [AlarmStore] (ADR-0050). Pure (org.json only); unreadable data reads as empty. */
object AlarmCodec {

    fun encodeItems(items: List<AlarmItem>): String = JSONArray().also { array ->
        items.forEach {
            array.put(JSONObject().put("id", it.id).put("text", it.text).put("due", it.dueAtMillis).put("recurrence", it.recurrence))
        }
    }.toString()

    fun decodeItems(json: String?): List<AlarmItem> = decodeList(json) {
        AlarmItem(it.getString("id"), it.getString("text"), it.getLong("due"), it.getString("recurrence"))
    }

    fun encodeMemory(memory: Map<String, AlarmMemory>): String = JSONObject().also { obj ->
        memory.forEach { (id, m) ->
            obj.put(id, JSONObject().put("due", m.dueAtMillis).put("setAt", m.setAtMillis ?: JSONObject.NULL).put("snoozed", m.snoozed))
        }
    }.toString()

    fun decodeMemory(json: String?): Map<String, AlarmMemory> =
        try {
            val obj = JSONObject(json ?: "{}")
            obj.keys().asSequence().associateWith { id ->
                val m = obj.getJSONObject(id)
                AlarmMemory(m.getLong("due"), if (m.isNull("setAt")) null else m.getLong("setAt"), m.optBoolean("snoozed"))
            }
        } catch (e: Exception) {
            emptyMap()
        }

    fun encodeRinging(ringing: List<RingingAlarm>): String = JSONArray().also { array ->
        ringing.forEach { array.put(JSONObject().put("id", it.id).put("due", it.dueAtMillis).put("since", it.sinceMillis)) }
    }.toString()

    fun decodeRinging(json: String?): List<RingingAlarm> = decodeList(json) {
        RingingAlarm(it.getString("id"), it.getLong("due"), it.getLong("since"))
    }

    fun encodeRung(rung: Map<String, Long>): String = JSONObject(rung).toString()

    fun decodeRung(json: String?): Map<String, Long> =
        try {
            val obj = JSONObject(json ?: "{}")
            obj.keys().asSequence().associateWith { obj.getLong(it) }
        } catch (e: Exception) {
            emptyMap()
        }

    fun encodeEvents(events: List<AlarmEvent>): String = JSONArray().also { array ->
        events.forEach {
            array.put(JSONObject().put("id", it.id).put("event", it.event).put("at", it.atMillis)
                .put("occurrence", it.occurrenceMillis).put("late", it.lateMillis))
        }
    }.toString()

    fun decodeEvents(json: String?): List<AlarmEvent> = decodeList(json) {
        AlarmEvent(it.getString("id"), it.getString("event"), it.getLong("at"), it.getLong("occurrence"), it.getLong("late"))
    }

    private fun <T> decodeList(json: String?, read: (JSONObject) -> T): List<T> =
        try {
            val array = JSONArray(json ?: "[]")
            (0 until array.length()).map { read(array.getJSONObject(it)) }
        } catch (e: Exception) {
            emptyList()
        }
}
