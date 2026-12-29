package expo.modules.tasknudges

import android.util.Log
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URLEncoder
import java.time.ZoneId
import java.util.concurrent.TimeUnit

/**
 * The two backend calls task nudges make without JS (ADR-0044): fetch the
 * open commitments, and set a commitment's status after Done / Drop on a
 * notification. Never throws: failures come back as [Result] values.
 */
class NudgeApi(private val config: NudgeConfigStore.Config) {

    sealed class Result<out T> {
        data class Ok<T>(val value: T) : Result<T>()
        object NotFound : Result<Nothing>()
        object AuthError : Result<Nothing>()
        object NetworkError : Result<Nothing>()
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .build()

    private fun request(path: String) = Request.Builder()
        .url(config.baseUrl + path)
        .header("Authorization", "Bearer ${config.token}")
        .header("Accept", "application/json")

    /** GET /commitments?status_filter=open, as the raw JSON array body. */
    fun fetchOpenCommitments(): Result<String> = call(request("/commitments?status_filter=open").get().build())

    /**
     * PATCH /commitments/{id} {"status": status}. The timezone tells the server
     * which local day a task that repeats every N days was done on (ADR-0049).
     */
    fun setStatus(commitmentId: String, status: String): Result<String> {
        val body = JSONObject().put("status", status).toString().toRequestBody("application/json".toMediaType())
        val zone = URLEncoder.encode(ZoneId.systemDefault().id, "UTF-8")
        return call(request("/commitments/$commitmentId?timezone=$zone").patch(body).build())
    }

    private fun call(request: okhttp3.Request): Result<String> =
        try {
            client.newCall(request).execute().use { response ->
                when {
                    response.isSuccessful -> Result.Ok(response.body?.string() ?: "")
                    response.code == 401 -> Result.AuthError
                    response.code == 404 -> Result.NotFound
                    else -> {
                        Log.w(TAG, "HTTP ${response.code} from ${request.url.encodedPath}")
                        Result.NetworkError
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Request failed: ${request.url.encodedPath}", e)
            Result.NetworkError
        }

    private companion object {
        const val TAG = "TaskNudgesApi"
        const val TIMEOUT_SECONDS = 15L
    }
}
