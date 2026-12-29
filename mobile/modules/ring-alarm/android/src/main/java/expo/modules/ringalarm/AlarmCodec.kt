package expo.modules.ringalarm

import org.json.JSONArray
import org.json.JSONObject

/** An alarm ringing now: which one, its time when it rang, and since when. */
data class RingingAlarm(val id: String, val dueAtMillis: Long, val sinceMillis: Long)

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

    private fun <T> decodeList(json: String?, read: (JSONObject) -> T): List<T> =
        try {
            val array = JSONArray(json ?: "[]")
            (0 until array.length()).map { read(array.getJSONObject(it)) }
        } catch (e: Exception) {
            emptyList()
        }
}
