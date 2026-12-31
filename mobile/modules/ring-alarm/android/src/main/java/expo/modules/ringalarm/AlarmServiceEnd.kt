package expo.modules.ringalarm

/**
 * Ends [AlarmService] once nothing rings, but never while it still owes
 * Android a startForeground() for a start it hasn't handled: Android crashes
 * the app for that. Pure, so it is tested on a plain JVM.
 *
 * [stopSelf] is Service.stopSelf(startId), which Android ignores when a newer
 * start is on its way. That start then ends the service through [onForeground].
 */
class AlarmServiceEnd(private val isRinging: () -> Boolean, private val stopSelf: (Int) -> Unit) {

    @Volatile
    private var handledStartId = 0

    /** The start [startId] was handled, up to and including startForeground(). */
    fun onForeground(startId: Int) {
        handledStartId = startId
        stopIfQuiet()
    }

    fun stopIfQuiet() {
        if (!isRinging()) stopSelf(handledStartId)
    }
}
