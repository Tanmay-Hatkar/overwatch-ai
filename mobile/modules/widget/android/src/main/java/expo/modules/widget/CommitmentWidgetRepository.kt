package expo.modules.widget

import android.content.Context
import android.util.Log
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeParseException

/**
 * CommitmentWidgetRepository.kt — thin HTTP client for the widget's data
 * source.
 *
 * Deliberately kept separate from [CommitmentWidgetWorker] (which owns
 * WorkManager scheduling and Glance-state persistence): this class only
 * knows how to turn "a stored config" into "a list of open commitments."
 *
 * No JSON/HTTP library dependency is added for this — org.json and
 * HttpURLConnection are both part of the Android SDK already.
 */
class CommitmentWidgetRepository(private val context: Context) {

    /**
     * Fetches the signed-in user's open commitments from the backend.
     *
     * Never throws — every external-call failure path (missing config,
     * DNS/timeout, non-2xx status, malformed body) is caught and converted
     * into a [WidgetFetchResult] so a bad network day can't crash the
     * background worker.
     */
    fun fetchOpenCommitments(): WidgetFetchResult {
        val config = WidgetConfigStore.read(context) ?: return WidgetFetchResult.AuthError

        var connection: HttpURLConnection? = null
        return try {
            val url = URL(config.baseUrl + ENDPOINT_PATH)
            connection = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("Authorization", "Bearer ${config.token}")
                setRequestProperty("Accept", "application/json")
                connectTimeout = CONNECT_TIMEOUT_MILLIS
                readTimeout = READ_TIMEOUT_MILLIS
            }

            when (val code = connection.responseCode) {
                HttpURLConnection.HTTP_OK -> {
                    val body = connection.inputStream.bufferedReader().use { it.readText() }
                    WidgetFetchResult.Success(parseCommitments(body))
                }
                HttpURLConnection.HTTP_UNAUTHORIZED -> WidgetFetchResult.AuthError
                else -> {
                    Log.w(TAG, "Unexpected response code $code fetching commitments for widget")
                    WidgetFetchResult.NetworkError
                }
            }
        } catch (e: Exception) {
            // Covers UnknownHostException (offline), SocketTimeoutException,
            // JSONException (malformed body), and anything else a widget
            // background job must survive without crashing the app process.
            Log.w(TAG, "Failed to fetch commitments for widget", e)
            WidgetFetchResult.NetworkError
        } finally {
            connection?.disconnect()
        }
    }

    /** Parses the `GET /commitments` JSON array body into widget rows. */
    private fun parseCommitments(body: String): List<WidgetCommitment> {
        val array = JSONArray(body)
        val items = mutableListOf<WidgetCommitment>()
        for (i in 0 until array.length()) {
            val obj = array.getJSONObject(i)
            val id = obj.optString("id", "")
            val text = obj.optString("text", "")
            if (id.isEmpty() || text.isEmpty()) continue
            if (isForLaterDay(obj.optString("due_on", ""))) continue
            val dueAtRaw = if (obj.isNull("due_at")) "" else obj.optString("due_at", "")
            val dueAtMillis = if (dueAtRaw.isNotEmpty()) parseBackendTimestamp(dueAtRaw) else null
            items.add(WidgetCommitment(id = id, text = text, dueAtEpochMillis = dueAtMillis))
        }
        return items
    }

    /**
     * True for a day task (a follow-up, ADR-0049) whose day hasn't come: it has
     * no time to show, so it would read as something to do now.
     */
    private fun isForLaterDay(dueOn: String): Boolean = try {
        LocalDate.parse(dueOn).isAfter(LocalDate.now())
    } catch (e: DateTimeParseException) {
        false // no day ("" or "null")
    }

    /**
     * Parses a backend `due_at` timestamp into epoch millis.
     *
     * The backend (Pydantic's datetime.isoformat()) normally emits an
     * offset-bearing string (e.g. "2026-07-09T14:30:00+00:00"), which
     * java.time.Instant.parse handles directly. Some rows can end up with a
     * naive (offset-less) due_at, so this falls back to treating it as UTC
     * rather than dropping the row's time entirely.
     */
    private fun parseBackendTimestamp(raw: String): Long? {
        return try {
            Instant.parse(raw).toEpochMilli()
        } catch (e: DateTimeParseException) {
            try {
                LocalDateTime.parse(raw).toInstant(ZoneOffset.UTC).toEpochMilli()
            } catch (e2: DateTimeParseException) {
                Log.w(TAG, "Unparseable due_at from backend: $raw", e2)
                null
            }
        }
    }

    private companion object {
        const val TAG = "CommitmentWidgetRepo"
        const val ENDPOINT_PATH = "/commitments?status_filter=open"
        const val CONNECT_TIMEOUT_MILLIS = 10_000
        const val READ_TIMEOUT_MILLIS = 10_000
    }
}
