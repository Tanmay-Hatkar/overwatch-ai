package expo.modules.ringalarm

import android.content.Context
import android.util.Log

/**
 * What alarms need with no JS running (ADR-0050): the alarms, when each is set
 * for, which are ringing or just rang, and what the server hasn't been told. Persistence
 * only; never throws. Written with commit(), not apply(): a phone that dies
 * right after must still ring.
 *
 * In device-protected storage, which is readable after a restart before the
 * phone is unlocked. So it holds only an alarm's id, time, repeat and title:
 * no account, token or other task.
 */
object AlarmStore {

    private const val PREFS = "hyperfocus_alarms"
    private const val KEY_ITEMS = "items"
    private const val KEY_MEMORY = "memory"
    private const val KEY_RINGING = "ringing"
    private const val KEY_RUNG = "rung"
    private const val KEY_EVENTS = "events"

    private fun prefs(context: Context) =
        context.createDeviceProtectedStorageContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun read(context: Context, key: String): String? =
        try {
            prefs(context).getString(key, null)
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not read $key", e)
            null
        }

    private fun write(context: Context, key: String, value: String) {
        try {
            prefs(context).edit().putString(key, value).commit()
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not write $key", e)
        }
    }

    fun items(context: Context) = AlarmCodec.decodeItems(read(context, KEY_ITEMS))

    fun writeItems(context: Context, items: List<AlarmItem>) = write(context, KEY_ITEMS, AlarmCodec.encodeItems(items))

    fun memory(context: Context) = AlarmCodec.decodeMemory(read(context, KEY_MEMORY))

    fun writeMemory(context: Context, memory: Map<String, AlarmMemory>) =
        write(context, KEY_MEMORY, AlarmCodec.encodeMemory(memory))

    /** The alarms ringing now, the newest last. */
    fun ringing(context: Context) = AlarmCodec.decodeRinging(read(context, KEY_RINGING))

    fun writeRinging(context: Context, ringing: List<RingingAlarm>) =
        write(context, KEY_RINGING, AlarmCodec.encodeRinging(ringing))

    /** Per alarm id, its own time the last ring was for; kept a few minutes, also once the alarm is off the list. */
    fun rung(context: Context) = AlarmCodec.decodeRung(read(context, KEY_RUNG))

    fun writeRung(context: Context, rung: Map<String, Long>) = write(context, KEY_RUNG, AlarmCodec.encodeRung(rung))

    @Synchronized
    fun addEvent(context: Context, event: AlarmEvent) =
        write(context, KEY_EVENTS, AlarmCodec.encodeEvents(AlarmCodec.decodeEvents(read(context, KEY_EVENTS)) + event))

    /** The events kept so far, oldest first; they are forgotten here. */
    @Synchronized
    fun takeEvents(context: Context): List<AlarmEvent> =
        AlarmCodec.decodeEvents(read(context, KEY_EVENTS)).also { if (it.isNotEmpty()) write(context, KEY_EVENTS, "[]") }
}
