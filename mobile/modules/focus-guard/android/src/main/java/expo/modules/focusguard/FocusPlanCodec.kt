package expo.modules.focusguard

import org.json.JSONArray
import org.json.JSONObject

/**
 * JSON <-> [FocusPlan], for the plan JS hands over (`setPlan`) and the copy
 * persisted for the accessibility service.
 *
 * The shape is the one focusGuard.js builds:
 * `{"blocks":[{"id","text","reminderPhrase","startMillis","endMillis"}],
 *   "packages":["com.instagram.android", ...]}`.
 * Malformed entries are skipped rather than failing the whole plan, and an
 * unreadable document decodes to [FocusPlan.EMPTY] — the guard then simply
 * flags nothing, which is the safe direction.
 */
object FocusPlanCodec {

    private val LOCAL_DAY = Regex("""\d{4}-\d{2}-\d{2}""")

    /** Parse a plan; never throws. */
    fun decode(json: String?): FocusPlan {
        if (json.isNullOrBlank()) return FocusPlan.EMPTY
        return try {
            val root = JSONObject(json)
            FocusPlan(
                blocks = decodeBlocks(root.optJSONArray("blocks")),
                packages = decodePackages(root.optJSONArray("packages")),
            )
        } catch (e: Exception) {
            FocusPlan.EMPTY
        }
    }

    /** Serialize a plan to the same shape [decode] reads. */
    fun encode(plan: FocusPlan): String {
        val blocks = JSONArray()
        plan.blocks.forEach { b ->
            blocks.put(
                JSONObject()
                    .put("id", b.id)
                    .put("text", b.text)
                    .put("reminderPhrase", b.reminderPhrase ?: JSONObject.NULL)
                    .put("startMillis", b.startMillis)
                    .put("endMillis", b.endMillis),
            )
        }
        val packages = JSONArray()
        plan.packages.sorted().forEach { packages.put(it) }
        return JSONObject().put("blocks", blocks).put("packages", packages).toString()
    }

    /** The running session's block (see FocusConstants.TIMER_BLOCK_PREFS), or null. */
    fun decodeTimerBlock(json: String?): GuardedBlock? =
        if (json.isNullOrBlank()) null else try {
            val obj = JSONObject(json)
            decodeBlock(obj)?.copy(session = true, countUp = obj.optBoolean("countUp", false))
        } catch (e: Exception) {
            null
        }

    /** Ended or paused sessions (see FocusConstants.ENDED_AT_KEY and PAUSED_AT_KEY): task id -> epoch millis; unreadable ones are skipped. */
    fun decodeEndedAt(json: String?): Map<String, Long> {
        if (json.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(json)
            obj.keys().asSequence().associateWith { obj.optLong(it, 0L) }.filterValues { it > 0L }
        } catch (e: Exception) {
            emptyMap()
        }
    }

    fun encodeSessionLog(log: SessionLog): String =
        JSONObject().put("key", log.key).put("drifts", log.drifts).put("cameBack", log.cameBack).toString()

    fun decodeSessionLog(json: String?): SessionLog? =
        if (json.isNullOrBlank()) null else try {
            val obj = JSONObject(json)
            SessionLog(obj.getString("key"), obj.optInt("drifts", 0), obj.optInt("cameBack", 0))
        } catch (e: Exception) {
            null
        }

    /** Tasks closed on a notification (see FocusConstants.CLOSED_ON_KEY); unreadable entries are skipped. */
    fun decodeClosedOn(json: String?): Map<String, String> {
        if (json.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(json)
            obj.keys().asSequence().associateWith { obj.optString(it) }.filterValues { LOCAL_DAY.matches(it) }
        } catch (e: Exception) {
            emptyMap()
        }
    }

    private fun decodeBlocks(array: JSONArray?): List<GuardedBlock> {
        if (array == null) return emptyList()
        return (0 until array.length()).mapNotNull { i -> decodeBlock(array.optJSONObject(i)) }
    }

    private fun decodeBlock(obj: JSONObject?): GuardedBlock? {
        if (obj == null) return null
        val id = obj.optString("id", "")
        val start = obj.optLong("startMillis", -1L)
        val end = obj.optLong("endMillis", -1L)
        if (id.isEmpty() || start < 0 || end <= start) return null
        val phrase = if (obj.isNull("reminderPhrase")) null else obj.optString("reminderPhrase", "")
        return GuardedBlock(
            id = id,
            text = obj.optString("text", ""),
            reminderPhrase = phrase?.takeIf { it.isNotBlank() },
            startMillis = start,
            endMillis = end,
        )
    }

    private fun decodePackages(array: JSONArray?): Set<String> {
        if (array == null) return emptySet()
        return (0 until array.length())
            .mapNotNull { i -> array.optString(i, "").trim().takeIf { it.isNotEmpty() } }
            .toSet()
    }
}
