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
 * offline.
 */
class NudgeSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        try {
            val config = NudgeConfigStore.read(applicationContext)
            var retry = false
            var confirmed = false
            if (config != null) {
                val api = NudgeApi(config)
                retry = !flushOps(api)
                when (val fetched = api.fetchOpenCommitments()) {
                    is NudgeApi.Result.Ok -> {
                        NudgeStore.writeItemsJson(applicationContext, fetched.value)
                        confirmed = true
                    }
                    NudgeApi.Result.NetworkError -> retry = true
                    else -> Unit
                }
            }
            NudgeEngine.replan(applicationContext, confirmed = confirmed)
            NudgeEngine.notifyChanged(applicationContext)
            if (retry && runAttemptCount < MAX_RETRIES) Result.retry() else Result.success()
        } catch (e: Exception) {
            // doWork must never throw: an uncaught error would crash a foreground app.
            Log.w(TAG, "Task nudge refresh failed", e)
            Result.success()
        }
    }

    /** Send queued status writes; false if any must be retried. */
    private fun flushOps(api: NudgeApi): Boolean {
        var ok = true
        for ((id, status) in NudgeStore.readOps(applicationContext)) {
            when (api.setStatus(id, status)) {
                is NudgeApi.Result.Ok, NudgeApi.Result.NotFound -> NudgeStore.removeOp(applicationContext, id)
                NudgeApi.Result.AuthError -> return true // signed out: keep them for the next sign-in
                NudgeApi.Result.NetworkError -> ok = false
            }
        }
        return ok
    }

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
