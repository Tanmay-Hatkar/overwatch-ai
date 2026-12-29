package expo.modules.focusguard

import org.json.JSONArray
import org.json.JSONObject

/**
 * Usage-log entries the distraction guard queues for JS to upload to
 * POST /usage/events (ADR-0036): which app pulled the user away and during
 * which block, when the nudge showed, and how and how fast it was
 * answered. Package names are allowed in the usage log; nothing about the
 * app's content is ever read.
 *
 * Pure (org.json only), so the JVM tests pin the entry shapes and the
 * bounded queue. Each entry is {"type", "at" (epoch ms), "properties"};
 * JS adds the event id and converts the time.
 */
object UsageEvents {

    /**
     * The user brought [observedPackage] up during guarded [blockId].
     * [nudged]: a nudge was due; whether it appeared is [nudgeShown] or [nudgeBlocked].
     */
    fun distraction(observedPackage: String, blockId: String, nudged: Boolean, atMillis: Long): JSONObject =
        entry(
            "distraction_detected",
            atMillis,
            JSONObject().put("block_id", blockId).put("package", observedPackage).put("nudged", nudged),
        )

    /** The nudge screen opened over [observedPackage]. */
    fun nudgeShown(blockId: String, observedPackage: String, canSnooze: Boolean, atMillis: Long): JSONObject =
        entry(
            "nudge_shown",
            atMillis,
            JSONObject().put("block_id", blockId).put("package", observedPackage).put("can_snooze", canSnooze),
        )

    /** The phone did not let the nudge for [blockId] appear. */
    fun nudgeBlocked(blockId: String, observedPackage: String, atMillis: Long): JSONObject =
        entry("nudge_blocked", atMillis, JSONObject().put("block_id", blockId).put("package", observedPackage))

    /**
     * The nudge was answered. [response] is went_back, snoozed, moved,
     * dismissed (Back) or ignored (left without choosing). Time to respond
     * is measured from [shownAtMillis] when known.
     */
    fun nudgeResponse(
        blockId: String,
        observedPackage: String?,
        response: String,
        shownAtMillis: Long,
        atMillis: Long,
    ): JSONObject {
        val props = JSONObject().put("block_id", blockId).put("response", response)
        if (!observedPackage.isNullOrBlank()) props.put("package", observedPackage)
        if (shownAtMillis in 1..atMillis) props.put("response_ms", atMillis - shownAtMillis)
        return entry("nudge_response", atMillis, props)
    }

    /** Something in the guard failed; [operation] names where. */
    fun nativeError(operation: String, error: Throwable, atMillis: Long): JSONObject =
        entry(
            "native_error",
            atMillis,
            JSONObject()
                .put("module", "focus_guard")
                .put("operation", operation)
                .put("message", "${error.javaClass.simpleName}: ${error.message.orEmpty()}".take(MESSAGE_MAX)),
        )

    /**
     * True for an entry about the throwaway "Test the guard" block. It is not
     * real use, so it is never queued and no app name leaves the phone.
     * The prefix matches TEST_BLOCK_ID_PREFIX in guardReadiness.js.
     */
    fun isGuardTest(entry: JSONObject): Boolean =
        isGuardTestId(entry.optJSONObject("properties")?.optString("block_id").orEmpty())

    /** True for the throwaway "Test the guard" block's id. */
    fun isGuardTestId(blockId: String): Boolean = blockId.startsWith(TEST_BLOCK_ID_PREFIX)

    /**
     * [queueJson] (a JSON array, or null) with [entry] appended, keeping only
     * the newest [max] entries. A corrupt queue is replaced, not appended to.
     */
    fun append(queueJson: String?, entry: JSONObject, max: Int): String {
        val queue = try {
            JSONArray(queueJson ?: "[]")
        } catch (e: Exception) {
            JSONArray()
        }
        queue.put(entry)
        val drop = queue.length() - max
        if (drop <= 0) return queue.toString()
        val kept = JSONArray()
        for (i in drop until queue.length()) kept.put(queue.get(i))
        return kept.toString()
    }

    private fun entry(type: String, atMillis: Long, properties: JSONObject): JSONObject =
        JSONObject().put("type", type).put("at", atMillis).put("properties", properties)

    private const val TEST_BLOCK_ID_PREFIX = "guard-test-"
    private const val MESSAGE_MAX = 500
}
