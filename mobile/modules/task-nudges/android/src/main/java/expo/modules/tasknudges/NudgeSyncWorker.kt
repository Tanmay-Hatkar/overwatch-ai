package expo.modules.tasknudges

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * Keeps task nudges current when the app isn't opened (ADR-0044), the same
 * WorkManager pattern as the home-screen widget (ADR-0020).
 *
 * Each run: send Done / Drop answers given on notifications, fetch the open
 * commitments, then re-plan. Runs about hourly, right after sign-in, after a
 * notification answer, and after a reboot. A failed fetch still re-plans
 * from the last commitments seen, so a new day's nudges are laid out even
 * offline. A timer notification that was swiped away comes back too.
 */
class NudgeSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        try {
            val retry = synchronized(StatusFlush) { refresh() }
            NudgeEngine.restoreTimer(applicationContext)
            NudgeEngine.notifyChanged(applicationContext)
            if (retry && runAttemptCount < MAX_RETRIES) Result.retry() else Result.success()
        } catch (e: Exception) {
            // doWork must never throw: an uncaught error would crash a foreground app.
            Log.w(TAG, "Task nudge refresh failed", e)
            Result.success()
        }
    }

    /**
     * Flush, fetch and re-plan. Runs can overlap (a replaced run's request is
     * not interrupted), so the caller holds [StatusFlush]'s lock throughout.
     *
     * Returns:
     *   Whether something failed that is worth retrying.
     */
    private fun refresh(): Boolean {
        val config = NudgeConfigStore.read(applicationContext)
        if (config == null) {
            NudgeEngine.replan(applicationContext)
            return false
        }
        val api = NudgeApi(config)
        val flushed = flushOps(api)
        val order = NudgeEngine.fetches.start()
        val fetched = api.fetchOpenCommitments()
        if (fetched is NudgeApi.Result.Ok) {
            NudgeEngine.storeAndReplan(applicationContext, fetched.value, config, order, confirmed = true)
        } else {
            NudgeEngine.replan(applicationContext)
        }
        return !flushed || fetched is NudgeApi.Result.NetworkError
    }

    /** Send queued status writes; false if any must be retried. */
    private fun flushOps(api: NudgeApi): Boolean = StatusFlush.run(
        read = { NudgeStore.readOps(applicationContext) },
        send = { id, status ->
            when (api.setStatus(id, status)) {
                is NudgeApi.Result.Ok, NudgeApi.Result.NotFound -> StatusFlush.Outcome.SENT
                NudgeApi.Result.AuthError -> StatusFlush.Outcome.SIGNED_OUT
                NudgeApi.Result.NetworkError -> StatusFlush.Outcome.FAILED
            }
        },
        remove = { op -> NudgeStore.removeOp(applicationContext, op) },
    )

    companion object {
        private const val TAG = "TaskNudgesWorker"
        private const val MAX_RETRIES = 5

        /** The hourly refresh; kept if already scheduled. */
        fun schedulePeriodic(context: Context) {
            try {
                val request = PeriodicWorkRequestBuilder<NudgeSyncWorker>(NudgeConstants.REFRESH_MINUTES, TimeUnit.MINUTES).build()
                WorkManager.getInstance(context)
                    .enqueueUniquePeriodicWork(NudgeConstants.WORK_PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
            } catch (e: Exception) {
                Log.w(TAG, "Could not schedule the periodic refresh", e)
            }
        }

        /** One run as soon as the network allows (after an answer, sign-in, boot). */
        fun flushSoon(context: Context) {
            try {
                val request = OneTimeWorkRequestBuilder<NudgeSyncWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(context).enqueueUniqueWork(NudgeConstants.WORK_NOW, ExistingWorkPolicy.REPLACE, request)
            } catch (e: Exception) {
                Log.w(TAG, "Could not enqueue a refresh", e)
            }
        }

        fun cancelAll(context: Context) {
            try {
                WorkManager.getInstance(context).cancelUniqueWork(NudgeConstants.WORK_PERIODIC)
                WorkManager.getInstance(context).cancelUniqueWork(NudgeConstants.WORK_NOW)
            } catch (e: Exception) {
                // best-effort
            }
        }
    }
}
