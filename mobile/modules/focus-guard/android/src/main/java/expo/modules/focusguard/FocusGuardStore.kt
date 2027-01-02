package expo.modules.focusguard

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.util.TimeZone

/**
 * SharedPreferences-backed state for the distraction guard, private to the
 * app. The accessibility service runs even when no JS runtime is alive, so
 * everything it needs is persisted here:
 *
 *  - the guard switch (on only after the user consented in-app);
 *  - the cached plan (guarded blocks for today and the coming days, ADR-0046,
 *    + distracting packages);
 *  - per-occurrence nudge memory (snooze used, quiet-until);
 *  - a queue of answered nudges waiting for JS to post them;
 *  - the private usage log's switch and queue (ADR-0036);
 *  - when the phone last blocked a nudge, until one appears again (ADR-0047);
 *  - how often the running session was drifted from and come back to (ADR-0054).
 *
 * The answered-nudge queue holds only the block id, the outcome and when it
 * was chosen — the same three fields POST /focus/events accepts (ADR-0029).
 * The usage-log queue does name the distracting app's package, and only
 * while JS has switched the usage log on (it is off until then).
 *
 * Single responsibility: persistence only. Every method is best-effort and
 * never throws; methods are synchronized because the service (main thread)
 * and the Expo module (background thread) share these prefs.
 */
object FocusGuardStore {

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(FocusConstants.PREFS_NAME, Context.MODE_PRIVATE)

    // -- guard switch -------------------------------------------------------

    @Synchronized
    fun isEnabled(context: Context): Boolean =
        try {
            prefs(context).getBoolean(FocusConstants.PREFS_KEY_ENABLED, false)
        } catch (e: Exception) {
            false
        }

    @Synchronized
    fun setEnabled(context: Context, enabled: Boolean) {
        try {
            prefs(context).edit().putBoolean(FocusConstants.PREFS_KEY_ENABLED, enabled).apply()
        } catch (e: Exception) {
            // best-effort
        }
    }

    // -- plan ---------------------------------------------------------------

    /**
     * The cached plan without tasks since closed on a notification
     * (ADR-0045) or whose session ended or is paused (ADR-0054), plus the running
     * session's block (ADR-0044) when one runs.
     */
    @Synchronized
    fun readPlan(context: Context): FocusPlan =
        try {
            FocusPlanCodec.decode(prefs(context).getString(FocusConstants.PREFS_KEY_PLAN, null))
                .withoutClosed(readClosedOn(context), TimeZone.getDefault())
                .withoutEnded(readEndedAt(context))
                .withoutPaused(readPausedTask(context))
                .withBlock(readTimerBlock(context))
        } catch (e: Exception) {
            FocusPlan.EMPTY
        }

    private fun timerPrefs(context: Context): SharedPreferences =
        context.getSharedPreferences(FocusConstants.TIMER_BLOCK_PREFS, Context.MODE_PRIVATE)

    private fun readTimerBlock(context: Context): GuardedBlock? =
        try {
            FocusPlanCodec.decodeTimerBlock(timerPrefs(context).getString(FocusConstants.TIMER_BLOCK_KEY, null))
        } catch (e: Exception) {
            null
        }

    private fun readClosedOn(context: Context): Map<String, String> =
        try {
            FocusPlanCodec.decodeClosedOn(timerPrefs(context).getString(FocusConstants.CLOSED_ON_KEY, null))
        } catch (e: Exception) {
            emptyMap()
        }

    private fun readEndedAt(context: Context): Map<String, Long> =
        try {
            FocusPlanCodec.decodeEndedAt(timerPrefs(context).getString(FocusConstants.ENDED_AT_KEY, null))
        } catch (e: Exception) {
            emptyMap()
        }

    private fun readPausedTask(context: Context): String? =
        try {
            timerPrefs(context).getString(FocusConstants.PAUSED_TASK_KEY, null)
        } catch (e: Exception) {
            null
        }

    /** Store [plan] and drop nudge memory for occurrences neither in it nor on the current session, paused or not. */
    @Synchronized
    fun writePlan(context: Context, plan: FocusPlan) {
        try {
            val keep = plan.blocks.map { it.key }.toSet() + listOfNotNull(readSession(context)?.key)
            val states = readStates(context).filterKeys { it in keep }
            prefs(context).edit()
                .putString(FocusConstants.PREFS_KEY_PLAN, FocusPlanCodec.encode(plan))
                .putString(FocusConstants.PREFS_KEY_NUDGE_STATE, encodeStates(states))
                .apply()
        } catch (e: Exception) {
            // best-effort: the previous plan stays in force
        }
    }

    @Synchronized
    fun clearPlan(context: Context) {
        try {
            prefs(context).edit()
                .remove(FocusConstants.PREFS_KEY_PLAN)
                .remove(FocusConstants.PREFS_KEY_NUDGE_STATE)
                .remove(FocusConstants.PREFS_KEY_SESSION)
                .apply()
        } catch (e: Exception) {
            // best-effort
        }
    }

    // -- the session's drifts (ADR-0054) ----------------------------------------

    /** Count drifts for the session with this block [key] from zero. */
    @Synchronized
    fun beginSession(context: Context, key: String) = writeSession(context, SessionLog(key))

    /** The drifts counted for the session with this block [key], or none. */
    @Synchronized
    fun sessionLog(context: Context, key: String): SessionLog =
        readSession(context)?.takeIf { it.key == key } ?: SessionLog(key)

    /** Update the session's count, if [key] is still the session being counted. */
    @Synchronized
    fun countSession(context: Context, key: String, change: (SessionLog) -> SessionLog) {
        val log = readSession(context)?.takeIf { it.key == key } ?: return
        writeSession(context, change(log))
    }

    private fun readSession(context: Context): SessionLog? =
        try {
            FocusPlanCodec.decodeSessionLog(prefs(context).getString(FocusConstants.PREFS_KEY_SESSION, null))
        } catch (e: Exception) {
            null
        }

    private fun writeSession(context: Context, log: SessionLog) {
        try {
            prefs(context).edit().putString(FocusConstants.PREFS_KEY_SESSION, FocusPlanCodec.encodeSessionLog(log)).apply()
        } catch (e: Exception) {
            // best-effort: the summary then counts one drift fewer
        }
    }

    // -- nudge memory ---------------------------------------------------------

    @Synchronized
    fun readState(context: Context, occurrenceKey: String): NudgeState? = readStates(context)[occurrenceKey]

    @Synchronized
    fun writeState(context: Context, occurrenceKey: String, state: NudgeState) {
        try {
            val states = readStates(context).toMutableMap()
            states[occurrenceKey] = state
            prefs(context).edit().putString(FocusConstants.PREFS_KEY_NUDGE_STATE, encodeStates(states)).apply()
        } catch (e: Exception) {
            // best-effort: worst case the nudge re-arms early
        }
    }

    private fun readStates(context: Context): Map<String, NudgeState> =
        try {
            val obj = JSONObject(prefs(context).getString(FocusConstants.PREFS_KEY_NUDGE_STATE, "{}") ?: "{}")
            obj.keys().asSequence().associateWith { key ->
                val s = obj.getJSONObject(key)
                NudgeState(
                    snoozeUsed = s.optBoolean("snoozeUsed", false),
                    quietUntilMillis = s.optLong("quietUntilMillis", 0L),
                )
            }
        } catch (e: Exception) {
            emptyMap()
        }

    private fun encodeStates(states: Map<String, NudgeState>): String {
        val obj = JSONObject()
        states.forEach { (key, s) ->
            obj.put(key, JSONObject().put("snoozeUsed", s.snoozeUsed).put("quietUntilMillis", s.quietUntilMillis))
        }
        return obj.toString()
    }

    // -- nudges the phone blocked ----------------------------------------------

    /** When the phone last kept a nudge from appearing (epoch ms); 0 when the latest one appeared. */
    @Synchronized
    fun popupBlockedAt(context: Context): Long =
        try {
            prefs(context).getLong(FocusConstants.PREFS_KEY_BLOCKED_AT, 0L)
        } catch (e: Exception) {
            0L
        }

    @Synchronized
    fun setPopupBlockedAt(context: Context, atMillis: Long) {
        try {
            prefs(context).edit().putLong(FocusConstants.PREFS_KEY_BLOCKED_AT, atMillis).apply()
        } catch (e: Exception) {
            // best-effort
        }
    }

    // -- answered-nudge queue -------------------------------------------------

    /** Append one answered nudge for JS to post to POST /focus/events. */
    @Synchronized
    fun enqueueOutcome(context: Context, blockId: String, outcome: FocusOutcome, occurredAtMillis: Long) {
        try {
            val p = prefs(context)
            val queue = JSONArray(p.getString(FocusConstants.PREFS_KEY_OUTCOME_QUEUE, "[]"))
            queue.put(
                JSONObject()
                    .put("blockId", blockId)
                    .put("outcome", outcome.wire)
                    .put("occurredAt", occurredAtMillis),
            )
            p.edit().putString(FocusConstants.PREFS_KEY_OUTCOME_QUEUE, queue.toString()).apply()
        } catch (e: Exception) {
            // best-effort: a lost outcome only means one fewer data point
        }
    }

    /** Read and clear the queue as plain maps (the Expo bridge turns them into JS objects). */
    @Synchronized
    fun drainOutcomes(context: Context): List<Map<String, Any>> =
        try {
            val p = prefs(context)
            val queue = JSONArray(p.getString(FocusConstants.PREFS_KEY_OUTCOME_QUEUE, "[]") ?: "[]")
            p.edit().remove(FocusConstants.PREFS_KEY_OUTCOME_QUEUE).apply()
            (0 until queue.length()).map { i ->
                val entry = queue.getJSONObject(i)
                mapOf(
                    "blockId" to entry.getString("blockId"),
                    "outcome" to entry.getString("outcome"),
                    "occurredAt" to entry.getLong("occurredAt").toDouble(),
                )
            }
        } catch (e: Exception) {
            emptyList()
        }

    // -- usage log (ADR-0036) -------------------------------------------------

    @Synchronized
    fun isUsageLogEnabled(context: Context): Boolean =
        try {
            prefs(context).getBoolean(FocusConstants.PREFS_KEY_USAGE_ENABLED, false)
        } catch (e: Exception) {
            false
        }

    /** Switch usage logging; switching it off also drops anything queued. */
    @Synchronized
    fun setUsageLogEnabled(context: Context, enabled: Boolean) {
        try {
            val edit = prefs(context).edit().putBoolean(FocusConstants.PREFS_KEY_USAGE_ENABLED, enabled)
            if (!enabled) edit.remove(FocusConstants.PREFS_KEY_USAGE_QUEUE)
            edit.apply()
        } catch (e: Exception) {
            // best-effort
        }
    }

    /** Queue one usage-log entry (see [UsageEvents]) if the usage log is on; guard tests are skipped. */
    @Synchronized
    fun enqueueUsage(context: Context, entry: JSONObject) {
        try {
            if (!isUsageLogEnabled(context) || UsageEvents.isGuardTest(entry)) return
            val p = prefs(context)
            val queue = UsageEvents.append(
                p.getString(FocusConstants.PREFS_KEY_USAGE_QUEUE, null),
                entry,
                FocusConstants.USAGE_QUEUE_MAX,
            )
            p.edit().putString(FocusConstants.PREFS_KEY_USAGE_QUEUE, queue).apply()
        } catch (e: Exception) {
            // best-effort: a lost entry only means one fewer data point
        }
    }

    /** Read and clear the usage-log queue, as a JSON array string. */
    @Synchronized
    fun drainUsage(context: Context): String =
        try {
            val p = prefs(context)
            val queue = p.getString(FocusConstants.PREFS_KEY_USAGE_QUEUE, null) ?: "[]"
            p.edit().remove(FocusConstants.PREFS_KEY_USAGE_QUEUE).apply()
            queue
        } catch (e: Exception) {
            "[]"
        }
}
