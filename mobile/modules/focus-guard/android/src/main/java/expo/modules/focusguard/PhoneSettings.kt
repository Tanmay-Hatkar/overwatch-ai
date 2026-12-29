package expo.modules.focusguard

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings

/**
 * Settings pages of Xiaomi phones (MIUI, HyperOS) the guard and the timer
 * depend on (ADR-0047). Android has no standard page for most of them, and
 * their names differ between versions, so each has fallbacks.
 */
object PhoneSettings {

    private const val SECURITY_APP = "com.miui.securitycenter"

    /**
     * Open the closest page to [page] that this phone has: "popups",
     * "autostart", "quick_ball" or "lock_screen".
     *
     * @return false when none opened
     */
    fun open(context: Context, page: String): Boolean = candidates(context, page).any { tryOpen(context, it) }

    private fun candidates(context: Context, page: String): List<Intent> = when (page) {
        "popups" -> listOf(
            Intent("miui.intent.action.APP_PERM_EDITOR").setPackage(SECURITY_APP)
                .putExtra("extra_pkgname", context.packageName),
            appInfo(context),
        )
        "autostart" -> listOf(Intent("miui.intent.action.OP_AUTO_START").setPackage(SECURITY_APP), appInfo(context))
        "quick_ball" -> listOf(Intent("miui.intent.action.TOUCH_ASSISTANT_SETTINGS"), Intent(Settings.ACTION_SETTINGS))
        "lock_screen" -> listOf(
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
