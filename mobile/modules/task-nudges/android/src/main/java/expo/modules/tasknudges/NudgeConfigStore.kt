package expo.modules.tasknudges

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * What the background refresh and notification buttons need to call the
 * backend without JS: the API base URL and the session token. Same storage
 * as the widget's config (ADR-0020): a JSON file under noBackupFilesDir, which
 * Android never includes in cloud backups, so the token can't leak there.
 */
object NudgeConfigStore {

    data class Config(val baseUrl: String, val token: String)

    private const val FILE_NAME = "hyperfocus_task_nudges_config.json"

    private fun file(context: Context) = File(context.noBackupFilesDir, FILE_NAME)

    /** Best-effort: a failed write leaves the previous config. */
    fun write(context: Context, baseUrl: String, token: String) {
        try {
            file(context).writeText(JSONObject().put("baseUrl", baseUrl).put("token", token).toString())
        } catch (e: Exception) {
            // best-effort
        }
    }

    fun clear(context: Context) {
        try {
            file(context).delete()
        } catch (e: Exception) {
            // best-effort
        }
    }

    /** Null when signed out or never configured. */
    fun read(context: Context): Config? {
        val f = file(context)
        if (!f.exists()) return null
        return try {
            val json = JSONObject(f.readText())
            val baseUrl = json.optString("baseUrl", "").ifEmpty { return null }
            val token = json.optString("token", "").ifEmpty { return null }
            Config(baseUrl.trimEnd('/'), token)
        } catch (e: Exception) {
            null
        }
    }
}
