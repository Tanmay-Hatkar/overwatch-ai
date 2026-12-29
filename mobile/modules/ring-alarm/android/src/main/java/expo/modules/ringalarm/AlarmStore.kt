package expo.modules.ringalarm

import android.content.Context
import android.util.Log

/**
 * What alarms need with no JS running (ADR-0050): the alarms, when each is set
 * for, and which are ringing. Persistence only; never throws. Written with
 * commit(), not apply(): a phone that dies right after must still ring.
 */
object AlarmStore {

    private const val PREFS = "hyperfocus_alarms"
    private const val KEY_ITEMS = "items"
    private const val KEY_MEMORY = "memory"
    private const val KEY_RINGING = "ringing"

    private fun read(context: Context, key: String): String? =
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, null)
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not read $key", e)
            null
        }

    private fun write(context: Context, key: String, value: String) {
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(key, value).commit()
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
}
