package expo.modules.tasknudges

import android.app.Application
import android.content.Context
import android.util.Log
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * Puts a running timer's notification back whenever the app's process comes
 * back, without the app being opened (ADR-0047). Some phones (Xiaomi) remove
 * it with the process when the app is swiped away; the process then returns
 * for the distraction guard's service, an alarm or the hourly refresh.
 *
 * Expo's autolinking finds this class by its name and calls it from
 * Application.onCreate. It runs there, before any receiver, so a timer alarm
 * that started the process still alerts after it.
 */
class TaskNudgesPackage : Package {
    override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
        listOf(
            object : ApplicationLifecycleListener {
                override fun onCreate(application: Application) {
                    try {
                        NudgeEngine.restoreTimer(application)
                    } catch (e: Exception) {
                        // Never stop the app from starting over a notification.
                        Log.w("TaskNudges", "Could not restore the timer", e)
                    }
                }
            },
        )
}
