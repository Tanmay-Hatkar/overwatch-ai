package expo.modules.tasknudges

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * SharedPreferences-backed memory for task nudges and the timer (ADR-0044).
 *
 * Nudges fire, and their buttons are answered, while no JS runtime is
 * alive, so everything the planner and the action handler need is here:
 * the last commitments seen, settings, the planner's memory, the running
 * timer, the session that last ended, what is scheduled, server writes waiting for the network, and
 * usage-log events waiting for JS.
 *
 * Persistence only, best-effort: no method throws. Synchronized because
 * receivers (main thread), the worker and the Expo module (background
 * threads) share these prefs.
 */
object NudgeStore {

    private const val KEY_ITEMS = "items"
    private const val KEY_SETTINGS = "settings"
    private const val KEY_FIRED = "fired"
    private const val KEY_DEFERRED = "deferred"
    private const val KEY_CLOSED = "closedOn"
    private const val KEY_ANCHORS = "ladderAnchors"
    private const val KEY_KEPT = "keptMustDos"
    private const val KEY_TIMER = "timer"
    private const val KEY_ENDED = "endedSession"
    private const val KEY_SCHEDULED = "scheduled"
    private const val KEY_OPS = "pendingOps"
    private const val KEY_EVENTS = "events"

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(NudgeConstants.PREFS_NAME, Context.MODE_PRIVATE)

    private fun read(context: Context, key: String): String? =
        try {
            prefs(context).getString(key, null)
        } catch (e: Exception) {
            null
        }

    private fun write(context: Context, key: String, value: String?) {
        try {
            val edit = prefs(context).edit()
            if (value == null) edit.remove(key) else edit.putString(key, value)
            edit.apply()
        } catch (e: Exception) {
            // best-effort
        }
    }

    @Synchronized fun readItemsJson(context: Context): String? = read(context, KEY_ITEMS)

    @Synchronized fun writeItemsJson(context: Context, json: String) = write(context, KEY_ITEMS, json)

    @Synchronized fun readSettings(context: Context): NudgeSettings = NudgeCodec.decodeSettings(read(context, KEY_SETTINGS))

    @Synchronized fun writeSettings(context: Context, settings: NudgeSettings) =
        write(context, KEY_SETTINGS, NudgeCodec.encodeSettings(settings))

    @Synchronized fun readFired(context: Context): Map<String, Long> = NudgeCodec.decodeLongMap(read(context, KEY_FIRED))

    @Synchronized fun writeFired(context: Context, fired: Map<String, Long>) =
        write(context, KEY_FIRED, NudgeCodec.encodeLongMap(fired))

    @Synchronized fun markFired(context: Context, key: String, atMillis: Long) =
        writeFired(context, readFired(context) + (key to atMillis))

    @Synchronized fun readDeferred(context: Context): Map<String, Deferral> = NudgeCodec.decodeDeferrals(read(context, KEY_DEFERRED))

    @Synchronized fun writeDeferred(context: Context, deferred: Map<String, Deferral>) =
        write(context, KEY_DEFERRED, NudgeCodec.encodeDeferrals(deferred))

    @Synchronized fun readClosed(context: Context): Map<String, String> = NudgeCodec.decodeStringMap(read(context, KEY_CLOSED))

    /** Also hands the days to the focus guard, whose cached plan still lists these tasks. */
    @Synchronized fun writeClosed(context: Context, closed: Map<String, String>) {
        val json = NudgeCodec.encodeStringMap(closed)
        write(context, KEY_CLOSED, json)
        shareClosedWithGuard(context, json)
    }

    private fun shareClosedWithGuard(context: Context, json: String?) {
        try {
            context.getSharedPreferences(NudgeConstants.TIMER_BLOCK_PREFS, Context.MODE_PRIVATE)
                .edit().putString(NudgeConstants.GUARD_CLOSED_KEY, json).apply()
        } catch (e: Exception) {
            // best-effort: the guard then waits for the app's next plan sync
        }
    }

    @Synchronized fun readAnchors(context: Context): Map<String, String> = NudgeCodec.decodeStringMap(read(context, KEY_ANCHORS))

    @Synchronized fun writeAnchors(context: Context, anchors: Map<String, String>) =
        write(context, KEY_ANCHORS, NudgeCodec.encodeStringMap(anchors))

    /** Must-do id -> local day the user answered Keep. */
    @Synchronized fun readKept(context: Context): Map<String, String> = NudgeCodec.decodeStringMap(read(context, KEY_KEPT))

    @Synchronized fun writeKept(context: Context, kept: Map<String, String>) =
        write(context, KEY_KEPT, NudgeCodec.encodeStringMap(kept))

    @Synchronized fun readTimer(context: Context): TimerState? = NudgeCodec.decodeTimer(read(context, KEY_TIMER))

    @Synchronized fun writeTimer(context: Context, timer: TimerState?) =
        write(context, KEY_TIMER, timer?.let { NudgeCodec.encodeTimer(it) })

    /** The last session to end: to be asked about, or answered and not yet dismissed (ADR-0054). */
    @Synchronized fun readEnded(context: Context): EndedSession? = NudgeCodec.decodeEnded(read(context, KEY_ENDED))

    @Synchronized fun writeEnded(context: Context, session: EndedSession?) =
        write(context, KEY_ENDED, session?.let { NudgeCodec.encodeEnded(it) })

    /** Tell the focus guard that this task's session is over, so its planned block stops guarding too. */
    @Synchronized
    fun shareEndedWithGuard(context: Context, commitmentId: String, atMillis: Long) {
        try {
            val prefs = context.getSharedPreferences(NudgeConstants.TIMER_BLOCK_PREFS, Context.MODE_PRIVATE)
            val oldest = atMillis - NudgeConstants.ENDED_KEPT_HOURS * 60 * 60_000L
            val ended = NudgeCodec.decodeLongMap(prefs.getString(NudgeConstants.GUARD_ENDED_KEY, null)).filterValues { it > oldest }
            prefs.edit().putString(NudgeConstants.GUARD_ENDED_KEY, NudgeCodec.encodeLongMap(ended + (commitmentId to atMillis))).apply()
        } catch (e: Exception) {
            // best-effort: the guard then covers the rest of the planned block
        }
    }

    /** Scheduled alarm keys -> fire time, so a re-plan can cancel what dropped out. */
    @Synchronized fun readScheduled(context: Context): Map<String, Long> = NudgeCodec.decodeLongMap(read(context, KEY_SCHEDULED))

    @Synchronized fun writeScheduled(context: Context, scheduled: Map<String, Long>) =
        write(context, KEY_SCHEDULED, NudgeCodec.encodeLongMap(scheduled))

    // -- Server writes waiting for the network ------------------------------------

    /** Queue a Done / Drop; a later one for the same task replaces it. */
    @Synchronized
    fun enqueueStatus(context: Context, op: StatusOp) =
        writeOps(context, readOps(context).filter { it.commitmentId != op.commitmentId } + op)

    private fun writeOps(context: Context, ops: List<StatusOp>) = write(context, KEY_OPS, NudgeCodec.encodeOps(ops))

    @Synchronized
    fun readOps(context: Context): List<StatusOp> = NudgeCodec.decodeOps(read(context, KEY_OPS))

    /** Drop a sent write; a different one queued for the same task meanwhile stays. */
    @Synchronized
    fun removeOp(context: Context, op: StatusOp) = writeOps(context, readOps(context) - op)

    /** Withdraw whatever write is still queued for a task. */
    @Synchronized
    fun withdrawOp(context: Context, commitmentId: String) =
        writeOps(context, readOps(context).filter { it.commitmentId != commitmentId })

    // -- Usage-log events for JS (ADR-0036) ---------------------------------------

    /** Queue one usage-log event; ids and numbers only, never task text. */
    @Synchronized
    fun enqueueEvent(context: Context, type: String, properties: Map<String, Any?>, atMillis: Long) {
        try {
            val queue = JSONArray(read(context, KEY_EVENTS) ?: "[]")
            val props = JSONObject()
            properties.forEach { (k, v) -> props.put(k, v ?: JSONObject.NULL) }
            queue.put(
                JSONObject()
                    .put("id", UUID.randomUUID().toString())
                    .put("type", type)
                    .put("properties", props)
                    .put("at", atMillis),
            )
            val start = maxOf(0, queue.length() - NudgeConstants.EVENT_QUEUE_MAX)
            val kept = JSONArray()
            for (i in start until queue.length()) kept.put(queue.get(i))
            write(context, KEY_EVENTS, kept.toString())
        } catch (e: Exception) {
            // best-effort: a lost event is one fewer data point
        }
    }

    /** Read and clear the event queue as plain maps for the Expo bridge. */
    @Synchronized
    fun drainEvents(context: Context): List<Map<String, Any?>> =
        try {
            val queue = JSONArray(read(context, KEY_EVENTS) ?: "[]")
            write(context, KEY_EVENTS, null)
            (0 until queue.length()).map { i ->
                val e = queue.getJSONObject(i)
                val props = e.getJSONObject("properties")
                mapOf(
                    "id" to e.getString("id"),
                    "type" to e.getString("type"),
                    "at" to e.getLong("at").toDouble(),
                    "properties" to props.keys().asSequence().associateWith { k -> props.opt(k).takeUnless { it == JSONObject.NULL } },
                )
            }
        } catch (e: Exception) {
            emptyList()
        }

    /** Forget everything (sign-out). */
    @Synchronized
    fun clear(context: Context) {
        try {
            prefs(context).edit().clear().apply()
            shareClosedWithGuard(context, null)
            context.getSharedPreferences(NudgeConstants.TIMER_BLOCK_PREFS, Context.MODE_PRIVATE)
                .edit().remove(NudgeConstants.GUARD_ENDED_KEY).apply()
        } catch (e: Exception) {
            // best-effort
        }
    }
}
