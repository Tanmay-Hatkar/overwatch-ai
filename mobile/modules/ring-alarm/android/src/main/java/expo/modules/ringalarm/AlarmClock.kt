package expo.modules.ringalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import java.time.ZoneId

/**
 * The alarms a person asked for (ADR-0050): sets them on the phone, starts
 * the ringing at their time, and takes Stop and Snooze.
 *
 * [sync] gets the open alarms from the task-nudges module, whichever way they
 * reached the phone (a chat reply, the app, the background refresh, a
 * restart). Everything after that works offline and with the app closed.
 * What happened is stored and announced by a broadcast inside the app
 * ([RingConstants.ACTION_ALARM_EVENT]): that module tells the server.
 *
 * All of it also works after a restart before the first unlock
 * ([AlarmBootReceiver]), when only this module's receivers, service and screen
 * run, the title stays hidden, and the server is told after the unlock.
 *
 * Separate from the ring for an ignored meeting ([RingAlarmReceiver]), which
 * JS schedules.
 */
object AlarmClock {

    private fun zone(): ZoneId = ZoneId.systemDefault()

    /** Make the phone's alarms match [items]: set, move or cancel, and silence one that no longer holds. */
    @Synchronized
    fun sync(context: Context, items: List<AlarmItem>, now: Long = System.currentTimeMillis()) {
        val before = AlarmStore.memory(context)
        val rung = AlarmPlan.recentRings(AlarmStore.rung(context), now)
        val memory = items.associate { it.id to AlarmPlan.remember(it, before[it.id], rung[it.id], now, zone()) }
        AlarmStore.writeRung(context, rung)
        AlarmStore.writeItems(context, items)
        AlarmStore.writeMemory(context, memory)
        before.keys.filter { memory[it]?.setAtMillis == null }.forEach { cancel(context, it) }
        memory.forEach { (id, m) -> m.setAtMillis?.let { set(context, id, it) } }

        val due = items.associate { it.id to it.dueAtMillis }
        val ringing = AlarmStore.ringing(context)
        if (ringing.isEmpty()) return
        AlarmStore.writeRinging(context, ringing.filter { due[it.id] == it.dueAtMillis })
        giveUpOld(context, now)
        AlarmRinger.refresh(context)
    }

    /** Set every alarm again: the phone forgets them when it restarts. */
    fun restore(context: Context) = sync(context, AlarmStore.items(context))

    /** An alarm's time came. Dropped unless the phone is still set for exactly that time. */
    @Synchronized
    fun onFired(context: Context, id: String, atMillis: Long, now: Long = System.currentTimeMillis()) {
        val memory = AlarmStore.memory(context)
        val item = AlarmStore.items(context).find { it.id == id }
        if (item == null || memory[id]?.setAtMillis != atMillis) {
            Log.i(RingConstants.TAG, "Dropped an outdated alarm")
            return
        }
        AlarmStore.writeRung(context, AlarmPlan.withRing(AlarmStore.rung(context), item, atMillis, now, zone()))
        remember(context, id, AlarmPlan.afterRing(item, now, zone()))
        if (AlarmPlan.givesUp(atMillis, now)) {
            missed(context, item, atMillis)
            return
        }
        val others = AlarmStore.ringing(context).filter { it.id != id }
        AlarmStore.writeRinging(context, others + RingingAlarm(id, item.dueAtMillis, now))
        AlarmRinger.refresh(context)
        report(context, item, RingConstants.EVENT_RANG, atMillis, now - atMillis)
    }

    /** Stop: this ring is over; a daily or weekly alarm is already set for its next one. */
    @Synchronized
    fun stop(context: Context, id: String) {
        val ring = silence(context, id) ?: return
        val item = AlarmStore.items(context).find { it.id == id } ?: return
        report(context, item, RingConstants.EVENT_STOPPED, ring.sinceMillis)
    }

    /** Snooze: quiet now, and ring again in [AlarmPlan.SNOOZE_MINUTES]. */
    @Synchronized
    fun snooze(context: Context, id: String, now: Long = System.currentTimeMillis()) {
        val ring = silence(context, id) ?: return
        val item = AlarmStore.items(context).find { it.id == id } ?: return
        remember(context, id, AlarmPlan.snoozed(item, now))
        report(context, item, RingConstants.EVENT_SNOOZED, ring.sinceMillis)
    }

    /** Give up on alarms that rang long enough without an answer, leaving a note that they did. */
    @Synchronized
    fun giveUpOld(context: Context, now: Long = System.currentTimeMillis()) {
        AlarmStore.ringing(context).filter { AlarmPlan.givesUp(it.sinceMillis, now) }.forEach { old ->
            silence(context, old.id)
            AlarmStore.items(context).find { it.id == old.id }?.let { missed(context, it, old.sinceMillis) }
        }
    }

    /** Take [id] off the ringing list; null when it wasn't on it. */
    private fun silence(context: Context, id: String): RingingAlarm? {
        val ringing = AlarmStore.ringing(context)
        val found = ringing.find { it.id == id } ?: return null
        AlarmStore.writeRinging(context, ringing - found)
        AlarmRinger.refresh(context)
        return found
    }

    private fun missed(context: Context, item: AlarmItem, atMillis: Long) {
        AlarmNotifier.postMissed(context, item, atMillis)
        report(context, item, RingConstants.EVENT_MISSED, atMillis)
    }

    private fun remember(context: Context, id: String, memory: AlarmMemory) {
        AlarmStore.writeMemory(context, AlarmStore.memory(context) + (id to memory))
        val at = memory.setAtMillis
        if (at == null) cancel(context, id) else set(context, id, at)
    }

    /** Keep [event] for the server; [ringMillis] is when the ring it is about went off. */
    private fun report(context: Context, item: AlarmItem, event: String, ringMillis: Long, lateMillis: Long = 0L) {
        val occurrence = AlarmPlan.occurrence(item, ringMillis, zone())
        AlarmStore.addEvent(context, AlarmEvent(item.id, event, System.currentTimeMillis(), occurrence, maxOf(0L, lateMillis)))
        // Nobody hears this before the first unlock; the event waits.
        context.sendBroadcast(Intent(RingConstants.ACTION_ALARM_EVENT).setPackage(context.packageName))
    }

    // -- AlarmManager --------------------------------------------------------------

    private fun manager(context: Context) = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

    /** Whether Android lets the app ring at an exact time (Android 12 can take it away). */
    fun canBeExact(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager(context).canScheduleExactAlarms()

    /** One pending ring per alarm: its Intent's data names the alarm, its extra the time. */
    private fun operation(context: Context, id: String, atMillis: Long, flags: Int): PendingIntent? =
        PendingIntent.getBroadcast(
            context,
            id.hashCode(),
            Intent(context, AlarmReceiver::class.java)
                .setAction(RingConstants.ACTION_CLOCK_ALARM)
                .setData(Uri.parse("hyperfocus-alarm://ring/" + Uri.encode(id)))
                .putExtra(RingConstants.EXTRA_COMMITMENT_ID, id)
                .putExtra(RingConstants.EXTRA_AT, atMillis),
            flags or PendingIntent.FLAG_IMMUTABLE,
        )

    /** Set [id] to ring at [atMillis]; one already past goes off at once. */
    private fun set(context: Context, id: String, atMillis: Long) {
        try {
            val operation = operation(context, id, atMillis, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
            if (canBeExact(context)) {
                manager(context).setAlarmClock(AlarmManager.AlarmClockInfo(atMillis, AlarmNotifier.openApp(context)), operation)
            } else {
                manager(context).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, operation)
            }
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not set an alarm", e)
        }
    }

    private fun cancel(context: Context, id: String) {
        try {
            val operation = operation(context, id, 0L, PendingIntent.FLAG_NO_CREATE) ?: return
            manager(context).cancel(operation)
            operation.cancel()
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not cancel an alarm", e)
        }
    }
}

/** An alarm's time came, or one of its notification's buttons was tapped. Not exported. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(RingConstants.EXTRA_COMMITMENT_ID) ?: return
        when (intent.action) {
            RingConstants.ACTION_CLOCK_ALARM -> AlarmClock.onFired(context, id, intent.getLongExtra(RingConstants.EXTRA_AT, 0L))
            RingConstants.ACTION_CLOCK_STOP -> AlarmClock.stop(context, id)
            RingConstants.ACTION_CLOCK_SNOOZE -> AlarmClock.snooze(context, id)
            // Android 14+ lets an ongoing notification be swiped away: it still rings, so show it again.
            RingConstants.ACTION_CLOCK_SHOW -> AlarmRinger.refresh(context)
        }
    }
}

/** The phone restarted and is still locked: set the alarms before anyone unlocks it. */
class AlarmBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_LOCKED_BOOT_COMPLETED) AlarmClock.restore(context)
    }
}
