package expo.modules.focusguard

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings

/**
 * Settings pages the guard and the timer depend on (ADR-0048). Every phone has
 * Android's standard pages. A maker's own page is tried first where one is
 * known, and simply doesn't open on other phones, so nothing here asks which
 * phone it is. The makers' pages were seen on a Redmi K20 with MIUI 12.
 */
object PhoneSettings {

    private const val MIUI_SECURITY_APP = "com.miui.securitycenter"

    /**
     * Open the closest page to [page] that this phone has: "popups",
     * "battery", "notifications", "autostart" or "quick_ball".
     *
     * @return false when none opened
     */
    fun open(context: Context, page: String): Boolean = candidates(context, page).any { tryOpen(context, it) }

    private fun candidates(context: Context, page: String): List<Intent> = when (page) {
        "popups" -> listOf(
            Intent("miui.intent.action.APP_PERM_EDITOR").setPackage(MIUI_SECURITY_APP)
                .putExtra("extra_pkgname", context.packageName),
            appInfo(context),
        )
        "autostart" -> listOf(Intent("miui.intent.action.OP_AUTO_START").setPackage(MIUI_SECURITY_APP), appInfo(context))
        "quick_ball" -> listOf(Intent("miui.intent.action.TOUCH_ASSISTANT_SETTINGS"), Intent(Settings.ACTION_SETTINGS))
        "battery" -> listOf(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), appInfo(context))
        "notifications" -> listOf(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
            appInfo(context),
        )
        else -> emptyList()
    }

    fun appInfo(context: Context): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))

    /** Starting the page is the only reliable check: newer Android hides whether another app has it. */
    private fun tryOpen(context: Context, intent: Intent): Boolean =
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            true
        } catch (e: Exception) {
            false // not on this phone, or not open to other apps
        }
}
