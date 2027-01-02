package expo.modules.tasknudges

import android.content.Context
import android.content.Intent
import android.text.format.DateFormat
import android.util.Log
import expo.modules.focusguard.FocusGuardService
import expo.modules.focusguard.FocusGuardStore
import java.time.LocalDate
import java.time.ZoneId

/**
 * Where everything that changes task nudges goes through (ADR-0044): a
 * re-plan, an alarm going off, a notification button, and the Focus tab's
 * session (ADR-0054), which is the task timer.
 *
 * Each entry point updates [NudgeStore], then re-plans with
 * [NudgePlanner] and reconciles alarms with [NudgeScheduler], so the
 * schedule always matches the latest commitments and answers, whether or
 * not the app is running. Server writes (Done / Drop) are queued and sent by
 * [NudgeSyncWorker]; usage-log events are queued for JS to upload.
 */
object NudgeEngine {

    private const val TAG = "TaskNudges"
    private const val MS_PER_MINUTE = 60_000L
    private const val MS_PER_DAY = 24 * 60 * MS_PER_MINUTE

    /** Answers that count as the user engaging with a task's nudge. */
    private val ANSWERS = setOf(
        NudgeNotifier.START,
        NudgeNotifier.SWITCH,
        NudgeNotifier.DONE,
        NudgeNotifier.LATER_1H,
        NudgeNotifier.TONIGHT,
        NudgeNotifier.DROP,
        NudgeNotifier.KEEP,
    )

    private val TIMER_KEYS =
        setOf(NudgeConstants.KEY_TIMER_END, NudgeConstants.KEY_TIMER_CHECK, NudgeConstants.KEY_TIMER_FORGOTTEN)

    private const val OUTCOME_FORGOTTEN = "forgotten"

    /** Numbers every commitments fetch, the app's and the worker's, for [storeAndReplan]. */
    val fetches = FetchOrder()

    private fun zone(): ZoneId = ZoneId.systemDefault()

    private fun items(context: Context) = NudgeCodec.decodeItems(NudgeStore.readItemsJson(context))

    private fun item(context: Context, commitmentId: String) = items(context).find { it.id == commitmentId }

    /** Only a one-off can be dropped from a notification: dropping a routine would end the series. */
    private fun canDrop(item: TaskItem?): Boolean = item?.isRecurring == false

    // -- Re-plan ---------------------------------------------------------------

    /**
     * Re-plan from the stored commitments and reconcile alarms.
     *
     * Args:
     *   confirmed: the stored list was just fetched after the queued status
     *     writes were sent, so it reflects them (see [NudgePlanner.liveClosed]).
     *
     * Returns:
     *   The plan now scheduled.
     */
    @Synchronized
    fun replan(context: Context, now: Long = System.currentTimeMillis(), confirmed: Boolean = false): List<PlannedNudge> {
        val zone = zone()
        val decoded = NudgeCodec.decodeItemsOrNull(NudgeStore.readItemsJson(context))
        val items = decoded.orEmpty()
        checkForgotten(context, now)
        if (decoded != null) dropClosedSession(context, decoded, now)
        val state = loadState(context, items, now, zone, confirmed)
        val plan = NudgePlanner.plan(items, now, zone, NudgeStore.readSettings(context), state, DateFormat.is24HourFormat(context))
            .take(NudgeScheduler.MAX_ALARMS)
        val exact = NudgeScheduler.canScheduleExact(context)
        NudgeScheduler.reconcile(context, plan).forEach { nudge ->
            NudgeStore.enqueueEvent(
                context,
                "reminder_scheduled",
                mapOf(
                    "commitment_id" to nudge.commitmentId,
                    "kind" to nudge.kind.wire,
                    "step" to nudge.step,
                    "fire_at_ms" to nudge.fireAtMillis,
                    "exact" to exact,
                ),
                now,
            )
        }
        syncTimer(context, now)
        // An unreadable list says nothing about the alarms: leave them set.
        if (decoded != null) AlarmBridge.sync(context, items)
        return plan
    }

    /**
     * Take in one commitment the server just returned and re-plan, without
     * waiting for the next list (ADR-0050): an alarm is set the moment chat
     * saves it. A list whose fetch is already under way may lack it, so that
     * one is dropped; the next one replaces this copy.
     */
    @Synchronized
    fun upsert(context: Context, itemJson: String): List<PlannedNudge> {
        fetches.apply(fetches.start())
        NudgeStore.writeItemsJson(context, NudgeCodec.upsert(NudgeStore.readItemsJson(context), itemJson))
        return replan(context)
    }

    /**
     * Store a fetched commitments list and re-plan from it, unless a list
     * whose fetch started later was already stored, or the user signed out (or
     * in again) since [config] was read: the list then belongs to a session
     * that is over.
     *
     * Args:
     *   order: what [fetches] gave when the fetch started.
     *
     * Returns:
     *   The plan now scheduled; empty when the list was dropped.
     */
    @Synchronized
    fun storeAndReplan(
        context: Context,
        json: String,
        config: NudgeConfigStore.Config,
        order: Long,
        confirmed: Boolean = false,
    ): List<PlannedNudge> {
        if (NudgeConfigStore.read(context) != config || !fetches.apply(order)) return emptyList()
        val before = items(context)
        NudgeStore.writeItemsJson(context, json)
        cancelOutdated(context, before, NudgeCodec.decodeItemsOrNull(json))
        return replan(context, confirmed = confirmed)
    }

    /** Take down the nudges still showing for tasks the new list closed or moved. */
    private fun cancelOutdated(context: Context, before: List<TaskItem>, after: List<TaskItem>?) {
        after ?: return
        val zone = zone()
        val current = after.associateBy { it.id }
        val showing = NudgeNotifier.showing(context)
        before.forEach { item ->
            val id = NudgeNotifier.notificationId(item.id)
            val shownAt = showing[id] ?: return@forEach
            if (NudgePlanner.nudgeOutdated(item, current[item.id], shownAt, zone)) NudgeNotifier.cancel(context, id)
        }
    }

    /** Prune the planner's memory and give each must-do its ladder anchor. */
    private fun loadState(context: Context, items: List<TaskItem>, now: Long, zone: ZoneId, confirmed: Boolean): PlannerState {
        val today = NudgePlanner.localDate(now, zone)
        val fired = NudgeStore.readFired(context).filterValues { it > now - 3 * MS_PER_DAY }
        NudgeStore.writeFired(context, fired)
        val deferred = NudgeStore.readDeferred(context).filterValues { it.atMillis > now - MS_PER_DAY }
        NudgeStore.writeDeferred(context, deferred)
        val pendingIds = NudgeStore.readOps(context).map { it.commitmentId }.toSet()
        val closed = NudgePlanner.liveClosed(NudgeStore.readClosed(context), pendingIds, items, today, confirmed)
        NudgeStore.writeClosed(context, closed)
        val anchors = NudgePlanner.storedAnchors(items, NudgeStore.readAnchors(context), today)
        NudgeStore.writeAnchors(context, anchors)
        val kept = NudgePlanner.liveKept(NudgeStore.readKept(context), items)
        NudgeStore.writeKept(context, kept)
        return PlannerState(
            firedKeys = fired.keys,
            deferred = deferred,
            closedOn = closed,
            ladderAnchors = anchors,
            kept = kept.keys,
            timerCommitmentId = NudgeStore.readTimer(context)?.commitmentId,
        )
    }

    // -- Alarms ------------------------------------------------------------------

    /** An alarm went off: post its nudge (or the timer's question) and remember it fired. */
    @Synchronized
    fun onAlarm(context: Context, intent: Intent) {
        val key = intent.getStringExtra(NudgeConstants.EXTRA_KEY) ?: return
        val now = System.currentTimeMillis()
        if (key in TIMER_KEYS) {
            onTimerAlarm(context, key, now)
            notifyChanged(context)
            return
        }
        val commitmentId = intent.getStringExtra(NudgeConstants.EXTRA_COMMITMENT_ID) ?: return
        val kind = intent.getStringExtra(NudgeConstants.EXTRA_KIND) ?: NudgeKind.TASK.wire
        val scheduled = NudgeStore.readScheduled(context)
        // The alarm carries its own time: a replan may already have dropped
        // the key from the stored schedule when a burst of alarms arrives.
        val fireAt = intent.getLongExtra(NudgeConstants.EXTRA_FIRE_AT, 0L).takeIf { it > 0L } ?: scheduled[key]
        val lateMs = fireAt?.let { maxOf(0L, now - it) }
        // One key is one delivery: clear any copy of this alarm a re-plan
        // re-armed, and drop it if it already went off or its task was kept.
        NudgeScheduler.cancelAlarm(context, key)
        val firedKeys = NudgeStore.readFired(context).keys
        if (NudgePlanner.dropOnFire(key, kind, commitmentId, firedKeys, NudgeStore.readKept(context).keys)) {
            NudgeStore.writeScheduled(context, scheduled - key)
            Log.i(TAG, "Dropped stale alarm $key")
            return
        }
        NudgeStore.markFired(context, key, now)
        NudgeStore.writeScheduled(context, scheduled - key)
        val skipped = NudgePlanner.skipLate(kind, lateMs)
        val shown = !skipped && NudgeNotifier.postNudge(
            context,
            key = key,
            commitmentId = commitmentId,
            kind = kind,
            title = intent.getStringExtra(NudgeConstants.EXTRA_TITLE) ?: "Hyperfocus",
            body = intent.getStringExtra(NudgeConstants.EXTRA_BODY) ?: "",
            fullScreen = intent.getBooleanExtra(NudgeConstants.EXTRA_FULL_SCREEN, false),
            canDrop = canDrop(item(context, commitmentId)),
            now = now,
        )
        NudgeStore.enqueueEvent(
            context,
            "reminder_delivered",
            mapOf(
                "commitment_id" to commitmentId,
                "kind" to kind,
                "step" to intent.getIntExtra(NudgeConstants.EXTRA_STEP, 0),
                "shown" to shown,
                "skipped_late" to skipped,
                "late_ms" to lateMs,
            ),
            now,
        )
        notifyChanged(context)
    }

    private fun onTimerAlarm(context: Context, key: String, now: Long) {
        if (checkForgotten(context, now)) return
        val timer = NudgeStore.readTimer(context)?.takeIf { it.isRunning } ?: return
        if (key == NudgeConstants.KEY_TIMER_END && timer.isCountdown) {
            NudgeNotifier.postTimeUp(context, timer, now)
        } else if (key == NudgeConstants.KEY_TIMER_CHECK && !timer.isCountdown) {
            NudgeStore.writeTimer(context, timer.asked(now))
            syncTimer(context, now)
            NudgeNotifier.postStillOnIt(context, timer, now)
        } else if (key == NudgeConstants.KEY_TIMER_FORGOTTEN) {
            syncTimer(context, now) // early, e.g. an inexact alarm: set it again
        }
    }

    // -- Buttons -----------------------------------------------------------------

    /** A notification (or full-screen alert) button was tapped. */
    fun onAction(context: Context, intent: Intent) {
        val action = intent.getStringExtra(NudgeConstants.EXTRA_ACTION) ?: return
        val commitmentId = intent.getStringExtra(NudgeConstants.EXTRA_COMMITMENT_ID) ?: return
        val key = intent.getStringExtra(NudgeConstants.EXTRA_KEY) ?: ""
        val kind = intent.getStringExtra(NudgeConstants.EXTRA_KIND) ?: NudgeKind.TASK.wire
        val postedAt = intent.getLongExtra(NudgeConstants.EXTRA_POSTED_AT, 0L)
        val now = System.currentTimeMillis()

        if (action == NudgeNotifier.LATER) {
            val item = item(context, commitmentId)
            NudgeNotifier.postLaterMenu(context, commitmentId, key, kind, item?.text, canDrop(item), postedAt)
            return
        }
        if (action == NudgeNotifier.DROP && !canDrop(item(context, commitmentId))) return
        checkForgotten(context, now)
        if (action == NudgeNotifier.START && askBeforeSwitching(context, commitmentId, key, kind, postedAt)) return
        apply(context, action, commitmentId, now)
        if (action in ANSWERS) {
            NudgeStore.enqueueEvent(
                context,
                "reminder_response",
                mapOf(
                    "commitment_id" to commitmentId,
                    "kind" to kind,
                    "action" to action.lowercase(),
                    "response_ms" to if (postedAt > 0) maxOf(0L, now - postedAt) else null,
                ),
                now,
            )
        }
        replan(context, now)
        notifyChanged(context)
        NudgeSyncWorker.flushSoon(context)
    }

    /**
     * Apply one answer or timer control to the stored state. Keep on the
     * stop question ends the must-do's ladder, so it doesn't count as engaging.
     */
    @Synchronized
    private fun apply(context: Context, action: String, commitmentId: String, now: Long) {
        val zone = zone()
        if (action in ANSWERS && action != NudgeNotifier.KEEP) engage(context, commitmentId, now, zone)
        when (action) {
            NudgeNotifier.START, NudgeNotifier.SWITCH ->
                startTimer(context, commitmentId, now, item(context, commitmentId)?.durationMinutes, "nudge")
            NudgeNotifier.FINISH -> finish(context, now)?.let { NudgeNotifier.postAsk(context, it, now) }
            NudgeNotifier.YES, NudgeNotifier.NOT_YET ->
                answer(context, commitmentId, action == NudgeNotifier.YES, now)?.let { NudgeNotifier.postSummary(context, it) }
            NudgeNotifier.DONE -> close(context, commitmentId, "done", now, zone)
            NudgeNotifier.DROP -> close(context, commitmentId, "abandoned", now, zone)
            NudgeNotifier.LATER_1H -> defer(context, commitmentId, now + NudgeConstants.LATER_MINUTES * MS_PER_MINUTE)
            NudgeNotifier.TONIGHT -> defer(context, commitmentId, tonight(now, zone))
            NudgeNotifier.KEEP -> keep(context, commitmentId, now, zone)
            NudgeNotifier.PAUSE -> updateTimer(context, now) { it.pause(now) }
            NudgeNotifier.RESUME -> updateTimer(context, now) { it.resume(now) }
            NudgeNotifier.EXTEND -> updateTimer(context, now) { it.extend(NudgeConstants.EXTEND_MINUTES, now) }
            NudgeNotifier.STILL_ON -> updateTimer(context, now) { it.stillOnIt(now) }
        }
    }

    /** "Tonight": 8 PM, or an hour from now once that's too close. */
    internal fun tonight(now: Long, zone: ZoneId): Long {
        val eight = NudgePlanner.localInstant(NudgePlanner.localDate(now, zone), NudgeConstants.TONIGHT_MINUTES, zone)
        return if (eight > now + 30 * MS_PER_MINUTE) eight else now + NudgeConstants.LATER_MINUTES * MS_PER_MINUTE
    }

    /**
     * Answering the must-do moves its ladder anchor to tomorrow: today isn't
     * an ignored day. Not once it's kept: its ladder stays over.
     */
    private fun engage(context: Context, commitmentId: String, now: Long, zone: ZoneId) {
        val anchors = NudgeStore.readAnchors(context)
        if (commitmentId !in anchors || commitmentId in NudgeStore.readKept(context)) return
        val tomorrow = NudgePlanner.localDate(now, zone).plusDays(1).toString()
        NudgeStore.writeAnchors(context, anchors + (commitmentId to tomorrow))
    }

    /** Keep on the stop question: the must-do stays, without its ladder. */
    private fun keep(context: Context, commitmentId: String, now: Long, zone: ZoneId) {
        val today = NudgePlanner.localDate(now, zone).toString()
        NudgeStore.writeKept(context, NudgeStore.readKept(context) + (commitmentId to today))
        NudgeNotifier.cancel(context, NudgeNotifier.notificationId(commitmentId))
    }

    private fun defer(context: Context, commitmentId: String, atMillis: Long) {
        val dueAt = item(context, commitmentId)?.dueAtMillis
        NudgeStore.writeDeferred(context, NudgeStore.readDeferred(context) + (commitmentId to Deferral(atMillis, dueAt)))
        NudgeNotifier.cancel(context, NudgeNotifier.notificationId(commitmentId))
    }

    /** Done or Drop: stop nudging now, and queue the server write. */
    private fun close(context: Context, commitmentId: String, status: String, now: Long, zone: ZoneId) {
        val item = item(context, commitmentId)
        val day = NudgePlanner.closedDay(item, now, zone)
        val occurrence = if (status == "done") NudgePlanner.finishedOccurrence(item, day, zone) else null
        NudgeStore.enqueueStatus(context, StatusOp(commitmentId, status, occurrence))
        taskClosed(context, commitmentId, if (status == "done") "done" else "dropped", now, day)
    }

    /**
     * A task was done, dropped or deleted (here, or in the app): take down
     * its nudge, forget its Later and its Keep, and stop its timer, recording
     * [outcome]. A [closedDay] is an answered day: no more nudges on it, and
     * it doesn't count as ignored for the must-do.
     */
    @Synchronized
    fun taskClosed(
        context: Context,
        commitmentId: String,
        outcome: String,
        now: Long = System.currentTimeMillis(),
        closedDay: LocalDate? = NudgePlanner.closedInAppDay(item(context, commitmentId), outcome, now, zone()),
    ) {
        if (closedDay != null) {
            engage(context, commitmentId, now, zone())
            NudgeStore.writeClosed(context, NudgeStore.readClosed(context) + (commitmentId to closedDay.toString()))
        }
        NudgeNotifier.cancel(context, NudgeNotifier.notificationId(commitmentId))
        NudgeStore.writeDeferred(context, NudgeStore.readDeferred(context) - commitmentId)
        NudgeStore.writeKept(context, NudgeStore.readKept(context) - commitmentId)
        if (NudgeStore.readTimer(context)?.commitmentId == commitmentId) stopTimer(context, now, outcome)
        settleQuestion(context, commitmentId, done = outcome == "done", now)
        turnOffAlarm(context, commitmentId, outcome)
    }

    /**
     * Turn off a closed alarm now, even if the next list can't be fetched. A
     * daily or weekly one that is done rings on, at the time that list gives.
     * A list whose fetch is already under way may still have it, so that one
     * is dropped.
     */
    private fun turnOffAlarm(context: Context, commitmentId: String, outcome: String) {
        val item = item(context, commitmentId) ?: return
        if (!item.isAlarm || (outcome == "done" && item.isRecurring)) return
        fetches.dropStarted()
        NudgeCodec.remove(NudgeStore.readItemsJson(context), commitmentId)?.let { NudgeStore.writeItemsJson(context, it) }
        AlarmBridge.sync(context, items(context))
    }

    /**
     * The user reopened a task in the app and the server has it: withdraw a
     * Done / Drop still queued for it, and let its nudges and the distraction
     * guard's block come back.
     */
    @Synchronized
    fun taskReopened(context: Context, commitmentId: String) {
        NudgeStore.withdrawOp(context, commitmentId)
        NudgeStore.writeClosed(context, NudgeStore.readClosed(context) - commitmentId)
    }

    // -- Timer ---------------------------------------------------------------

    /**
     * Start the task's timer, the focus session: a countdown of [minutes], or
     * a count-up when null. A pause of this same task's timer ends instead.
     */
    private fun startTimer(context: Context, commitmentId: String, now: Long, minutes: Int?, source: String) {
        val existing = NudgeStore.readTimer(context)
        if (existing?.commitmentId == commitmentId) {
            updateTimer(context, now) { it.resume(now) }
            return
        }
        if (existing != null) stopTimer(context, now, "switched")
        val timer = TimerState(
            commitmentId = commitmentId,
            text = item(context, commitmentId)?.text ?: "Your task",
            plannedMinutes = minutes,
            startedAtMillis = now,
            watched = FocusGuardService.isWatching(context),
        )
        NudgeStore.writeTimer(context, timer)
        NudgeStore.writeEnded(context, null)
        FocusGuardStore.beginSession(context, timer.guardKey)
        NudgeNotifier.cancel(context, NudgeNotifier.notificationId(commitmentId))
        NudgeNotifier.postTimer(context, timer, now)
        NudgeStore.enqueueEvent(
            context,
            "timer_started",
            mapOf("commitment_id" to commitmentId, "planned_minutes" to timer.plannedMinutes, "source" to source),
            now,
        )
        syncTimer(context, now)
    }

    /**
     * Stop the clock, recording actual against planned time, and return what
     * the session came to (null when no timer runs). Its task is left alone.
     */
    private fun endClock(context: Context, now: Long, outcome: String): EndedSession? {
        val timer = NudgeStore.readTimer(context) ?: return null
        val forgotten = outcome == OUTCOME_FORGOTTEN
        val log = FocusGuardStore.sessionLog(context, timer.guardKey)
        val session = EndedSession(
            commitmentId = timer.commitmentId,
            text = timer.text,
            countedMillis = if (forgotten) timer.countedWhenForgotten() else timer.countedMillis(now),
            drifts = log.drifts,
            cameBack = log.cameBack,
            watched = timer.watched && FocusGuardService.isWatching(context),
            forgotten = forgotten,
            endedAtMillis = timer.lastRanMillis(now),
        )
        NudgeStore.writeTimer(context, null)
        NudgeNotifier.cancel(context, NudgeConstants.TIMER_NOTIFICATION_ID)
        NudgeStore.enqueueEvent(
            context,
            "timer_stopped",
            mapOf(
                "commitment_id" to timer.commitmentId,
                "planned_minutes" to timer.plannedMinutes,
                "actual_minutes" to session.countedMillis?.let { ((it + MS_PER_MINUTE / 2) / MS_PER_MINUTE).toInt() },
                "outcome" to outcome,
            ),
            now,
        )
        quietPlannedTime(context, timer.commitmentId, session.endedAtMillis, now)
        syncTimer(context, now)
        return session
    }

    /** The task's planned time that began by [endedAt] was spent on the session: no popup and no late nudge for it. */
    private fun quietPlannedTime(context: Context, commitmentId: String, endedAt: Long, now: Long) {
        NudgeStore.shareEndedWithGuard(context, commitmentId, endedAt)
        val item = item(context, commitmentId) ?: return
        val at = NudgePlanner.occurrence(item, NudgePlanner.localDate(endedAt, zone()), zone())?.atMillis ?: return
        if (at <= endedAt) NudgeStore.markFired(context, NudgePlanner.timeKey(commitmentId, at), now)
    }

    /** Stop the timer because its task was closed, or another one starts: there is nothing to ask. */
    private fun stopTimer(context: Context, now: Long, outcome: String) {
        val session = endClock(context, now, outcome) ?: return
        NudgeStore.writeEnded(context, session.answered(done = true, now).takeIf { outcome == "done" })
    }

    // -- The focus session (ADR-0054) ----------------------------------------------

    /**
     * Start a session on a commitment the server just returned. It is guarded
     * from this moment: nothing here waits for the network.
     *
     * Args:
     *   itemJson: the commitment, which may not be in the stored list yet.
     *   minutes: how long the user gave it.
     *
     * Returns:
     *   Whether it started; false when the commitment isn't usable.
     */
    @Synchronized
    fun startSession(context: Context, itemJson: String, minutes: Int, now: Long = System.currentTimeMillis()): Boolean {
        val item = NudgeCodec.decodeOne(itemJson) ?: return false
        fetches.apply(fetches.start()) // as in upsert: a list already on its way may lack it
        NudgeStore.writeItemsJson(context, NudgeCodec.upsert(NudgeStore.readItemsJson(context), itemJson))
        startTimer(context, item.id, now, minutes, "app")
        replan(context, now)
        return true
    }

    /**
     * Done on the session: stop the clock. "Did you do it?" is still to be
     * answered. One that was left running too long is stopped as forgotten.
     */
    @Synchronized
    fun finish(context: Context, now: Long = System.currentTimeMillis()): EndedSession? {
        if (checkForgotten(context, now, notify = false)) return NudgeStore.readEnded(context)
        return endClock(context, now, "finished")?.also { NudgeStore.writeEnded(context, it) }
    }

    /**
     * The answer to "Did you do it?". Yes closes the task; Not yet leaves it
     * open. Given while the clock still runs (time's up, or Stop), it stops it.
     *
     * Returns:
     *   The answered session, or null when there is none to answer for this task.
     */
    @Synchronized
    fun answer(context: Context, commitmentId: String, done: Boolean, now: Long = System.currentTimeMillis()): EndedSession? {
        val running = NudgeStore.readTimer(context)
        if (running?.commitmentId == commitmentId) finish(context, now)
        val session = NudgeStore.readEnded(context)?.takeIf { it.commitmentId == commitmentId && it.done == null } ?: return null
        val answered = session.answered(done, now)
        NudgeStore.writeEnded(context, answered)
        NudgeNotifier.cancel(context, NudgeConstants.TIMER_NOTIFICATION_ID)
        if (done) {
            val settledAt = NudgePlanner.settledAt(item(context, commitmentId), session.endedAtMillis, now)
            close(context, commitmentId, "done", settledAt, zone())
        }
        return answered
    }

    /** The app's answer: as [answer], then re-plan and send it to the server. */
    fun answerInApp(context: Context, commitmentId: String, done: Boolean) {
        val now = System.currentTimeMillis()
        checkForgotten(context, now, notify = false)
        answer(context, commitmentId, done, now)
        replan(context, now)
        NudgeSyncWorker.flushSoon(context)
    }

    /** The app's +15 min and Resume. */
    @Synchronized
    fun extendInApp(context: Context) = changeInApp(context) { timer, now -> timer.extend(NudgeConstants.EXTEND_MINUTES, now) }

    @Synchronized
    fun resumeInApp(context: Context) = changeInApp(context) { timer, now -> timer.resume(now) }

    private fun changeInApp(context: Context, change: (TimerState, Long) -> TimerState) {
        val now = System.currentTimeMillis()
        if (!checkForgotten(context, now, notify = false)) updateTimer(context, now) { change(it, now) }
    }

    /** The user is done reading the summary. An unanswered question stays. */
    @Synchronized
    fun dismissSummary(context: Context) {
        if (NudgeStore.readEnded(context)?.done == null) return
        NudgeStore.writeEnded(context, null)
        NudgeNotifier.cancel(context, NudgeConstants.TIMER_NOTIFICATION_ID)
    }

    /** What the Focus tab shows: the running timer, else the session that ended, else neither. */
    @Synchronized
    fun currentSession(context: Context, now: Long = System.currentTimeMillis()): Pair<TimerState?, EndedSession?> {
        checkForgotten(context, now, notify = false)
        val ended = NudgeStore.readEnded(context)
        if (ended?.isStale(now) == true) NudgeStore.writeEnded(context, null)
        return NudgeStore.readTimer(context) to ended?.takeUnless { it.isStale(now) }
    }

    /**
     * Stop a timer that was left running (ADR-0054), so the hours nobody
     * worked never count, and ask about it quietly. Checked when its alarm
     * goes off and whenever anything else runs, as after a restart.
     *
     * Returns:
     *   Whether it was forgotten; its question is then waiting.
     */
    @Synchronized
    private fun checkForgotten(context: Context, now: Long, notify: Boolean = true): Boolean {
        val at = NudgeStore.readTimer(context)?.forgottenAtMillis(now) ?: return false
        if (now < at) return false
        val session = endClock(context, now, OUTCOME_FORGOTTEN) ?: return false
        NudgeStore.writeEnded(context, session)
        if (notify) NudgeNotifier.postAsk(context, session, now)
        return true
    }

    /** The timer's task, or the one being asked about, was closed or deleted elsewhere: stop, and don't ask. */
    private fun dropClosedSession(context: Context, items: List<TaskItem>, now: Long) {
        val timer = NudgeStore.readTimer(context)
        if (timer != null && !NudgePlanner.isOpen(timer.commitmentId, items)) stopTimer(context, now, "closed")
        val asking = NudgeStore.readEnded(context)?.takeIf { it.done == null } ?: return
        if (!NudgePlanner.isOpen(asking.commitmentId, items)) settleQuestion(context, asking.commitmentId, done = false, now)
    }

    /** The task was closed some other way while it was being asked about: done answers it, anything else drops it. */
    private fun settleQuestion(context: Context, commitmentId: String, done: Boolean, now: Long) {
        val asking = NudgeStore.readEnded(context)?.takeIf { it.commitmentId == commitmentId && it.done == null } ?: return
        NudgeStore.writeEnded(context, asking.answered(done = true, now).takeIf { done })
        NudgeNotifier.cancel(context, NudgeConstants.TIMER_NOTIFICATION_ID)
    }

    /** Start on a nudge while another task's timer is going: ask, in the nudge's place. Returns whether it asked. */
    private fun askBeforeSwitching(context: Context, commitmentId: String, key: String, kind: String, postedAt: Long): Boolean {
        val running = NudgeStore.readTimer(context)?.takeIf { it.commitmentId != commitmentId } ?: return false
        val text = item(context, commitmentId)?.text ?: "Your task"
        NudgeNotifier.postSwitch(context, running, commitmentId, text, key, kind, postedAt)
        return true
    }

    private fun updateTimer(context: Context, now: Long, change: (TimerState) -> TimerState) {
        val timer = NudgeStore.readTimer(context) ?: return
        val next = change(timer)
        NudgeStore.writeTimer(context, next)
        NudgeNotifier.postTimer(context, next, now)
        syncTimer(context, now)
    }

    /**
     * Stop a forgotten timer, or put back the notification of one that goes
     * on, if it was swiped away or the phone removed it with the app's
     * process. Silent, and leaves one that is still showing alone.
     */
    @Synchronized
    fun restoreTimer(context: Context) {
        checkForgotten(context, System.currentTimeMillis())
        if (NudgeStore.readTimer(context) != null && !NudgeNotifier.isTimerShowing(context)) repostTimer(context)
    }

    /** Re-draw the timer (after a reboot, an app update or a clock change). */
    fun repostTimer(context: Context, now: Long = System.currentTimeMillis()) {
        val timer = NudgeStore.readTimer(context) ?: return
        NudgeNotifier.postTimer(context, timer, now)
    }

    /** Point the timer's alarms and the focus guard's block at the current timer. */
    private fun syncTimer(context: Context, now: Long) {
        NudgeScheduler.cancelAlarm(context, NudgeConstants.KEY_TIMER_END)
        NudgeScheduler.cancelAlarm(context, NudgeConstants.KEY_TIMER_CHECK)
        NudgeScheduler.cancelAlarm(context, NudgeConstants.KEY_TIMER_FORGOTTEN)
        val timer = NudgeStore.readTimer(context)
        timer?.endAtMillis(now)?.takeIf { it > now }?.let {
            NudgeScheduler.setAlarm(context, NudgeConstants.KEY_TIMER_END, it, atChosenTime = true)
        }
        timer?.checkAtMillis(now)?.let { NudgeScheduler.setAlarm(context, NudgeConstants.KEY_TIMER_CHECK, it, atChosenTime = false) }
        timer?.forgottenAtMillis(now)?.let { NudgeScheduler.setAlarm(context, NudgeConstants.KEY_TIMER_FORGOTTEN, it, atChosenTime = false) }
        writeGuardBlock(context, timer, now)
    }

    /** The running session as a guarded focus block for the distraction guard, or when it was paused (see NudgeConstants). */
    private fun writeGuardBlock(context: Context, timer: TimerState?, now: Long) {
        try {
            val prefs = context.getSharedPreferences(NudgeConstants.TIMER_BLOCK_PREFS, Context.MODE_PRIVATE)
            val window = timer?.guardWindow(now)
            val block = if (timer == null || window == null) null else NudgeCodec.encodeGuardBlock(timer, window.first, window.second)
            prefs.edit()
                .putString(NudgeConstants.TIMER_BLOCK_KEY, block)
                .putString(NudgeConstants.GUARD_PAUSED_KEY, timer?.pausedAtMillis?.let { NudgeCodec.encodeLongMap(mapOf(timer.commitmentId to it)) })
                .apply()
        } catch (e: Exception) {
            // best-effort: the guard just won't cover this timer
        }
    }

    // -- Lifecycle ---------------------------------------------------------------

    /** Tell a live JS bridge that the plan or a task changed, so Today can reload. */
    fun notifyChanged(context: Context) {
        context.sendBroadcast(Intent(NudgeConstants.ACTION_CHANGED).setPackage(context.packageName))
    }

    /** Forget everything on sign-out. */
    @Synchronized
    fun reset(context: Context) {
        fetches.dropStarted()
        NudgeScheduler.cancelAll(context)
        NudgeNotifier.cancelAll(context)
        AlarmBridge.sync(context, emptyList()) // first: it queues what the store then forgets
        NudgeStore.clear(context)
        writeGuardBlock(context, null, System.currentTimeMillis())
    }
}
