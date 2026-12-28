package expo.modules.focusguard

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.format.DateFormat
import android.view.View
import android.widget.Button
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.util.Date

/**
 * Full-screen, plan-aware nudge (ADR-0034), patterned on the ring alarm's
 * RingActivity but quiet: no sound, no vibration, no lock-screen wake. It
 * only ever opens over a distracting app the user just brought up.
 *
 * Shows the planned task and until when ([NudgeContent]), in the app's
 * colours for light and dark, and three choices:
 *  - Go now  -> outcome went_back; leaves for the home screen.
 *  - Move it -> outcome moved; opens Hyperfocus, where JS opens the block's
 *               edit sheet so the user can pick a new time.
 *  - 5 more minutes -> outcome snoozed; quiet for five minutes, offered
 *               once per block occurrence.
 * Back, Home, or leaving the screen any other way counts as dismissed.
 * The usage log (ADR-0036) tells those apart: Back is "dismissed", leaving
 * without choosing (Home, screen off) is "ignored".
 *
 * Each answer goes through [record]: update the nudge memory, queue the
 * outcome for JS to POST /focus/events, queue the usage-log answer with
 * its time to respond, and signal a live JS bridge.
 */
class NudgeActivity : AppCompatActivity() {

    private var answered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_nudge)
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() = answer(FocusOutcome.DISMISSED, RESPONSE_DISMISSED)
            },
        )
        bind(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        answered = false
        bind(intent)
    }

    override fun onStop() {
        super.onStop()
        // Home, recents, screen off: the user left without choosing.
        if (!answered && !isChangingConfigurations) answer(FocusOutcome.DISMISSED, RESPONSE_IGNORED)
    }

    private fun bind(intent: Intent) {
        val end = intent.getLongExtra(FocusConstants.EXTRA_BLOCK_END, 0L)
        val until = DateFormat.getTimeFormat(this).format(Date(end))
        val content = NudgeContent.of(
            blockId = intent.getStringExtra(FocusConstants.EXTRA_BLOCK_ID).orEmpty(),
            text = intent.getStringExtra(FocusConstants.EXTRA_TEXT).orEmpty(),
            phrase = intent.getStringExtra(FocusConstants.EXTRA_PHRASE),
            untilLine = getString(R.string.focus_guard_until, until),
            fallbackTitle = getString(R.string.focus_guard_label),
        )

        findViewById<TextView>(R.id.nudgeTitle).text = content.title
        findViewById<TextView>(R.id.nudgeDetail).text = content.detail
        findViewById<Button>(R.id.nudgeGoNow).setOnClickListener { answer(FocusOutcome.WENT_BACK) }
        findViewById<Button>(R.id.nudgeMove).setOnClickListener { answer(FocusOutcome.MOVED) }
        findViewById<Button>(R.id.nudgeSnooze).apply {
            val canSnooze = intent.getBooleanExtra(FocusConstants.EXTRA_CAN_SNOOZE, false)
            visibility = if (canSnooze) View.VISIBLE else View.GONE
            setOnClickListener { answer(FocusOutcome.SNOOZED) }
        }
    }

    private fun answer(outcome: FocusOutcome, response: String = outcome.wire) {
        if (answered) return
        answered = true
        val blockId = intent.getStringExtra(FocusConstants.EXTRA_BLOCK_ID) ?: run {
            finish()
            return
        }
        record(
            this,
            GuardedBlock(
                id = blockId,
                text = intent.getStringExtra(FocusConstants.EXTRA_TEXT).orEmpty(),
                reminderPhrase = intent.getStringExtra(FocusConstants.EXTRA_PHRASE),
                startMillis = intent.getLongExtra(FocusConstants.EXTRA_BLOCK_START, 0L),
                endMillis = intent.getLongExtra(FocusConstants.EXTRA_BLOCK_END, 0L),
            ),
            outcome,
            System.currentTimeMillis(),
            NudgeAnswer(
                response = response,
                observedPackage = intent.getStringExtra(FocusConstants.EXTRA_PACKAGE),
                shownAtMillis = intent.getLongExtra(FocusConstants.EXTRA_SHOWN_AT, 0L),
            ),
        )
        try {
            when (outcome) {
                FocusOutcome.WENT_BACK -> startActivity(homeIntent())
                FocusOutcome.MOVED -> packageManager.getLaunchIntentForPackage(packageName)?.let {
                    startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                else -> Unit
            }
        } catch (e: Exception) {
            // The answer is already recorded; failing to switch screens is harmless.
        }
        finish()
    }

    private fun homeIntent(): Intent =
        Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    /** How the nudge was answered, for the usage log (ADR-0036). */
    data class NudgeAnswer(
        val response: String,
        val observedPackage: String?,
        val shownAtMillis: Long,
    )

    companion object {

        /** Usage-log response for Back on the nudge. */
        const val RESPONSE_DISMISSED = "dismissed"

        /** Usage-log response for leaving the nudge without choosing. */
        const val RESPONSE_IGNORED = "ignored"

        /** The intent the service uses to open the nudge for [block]. */
        fun intentFor(
            context: Context,
            block: GuardedBlock,
            canSnooze: Boolean,
            observedPackage: String,
            shownAtMillis: Long,
        ): Intent =
            Intent(context, NudgeActivity::class.java).apply {
                flags = FocusGuardService.NUDGE_FLAGS
                putExtra(FocusConstants.EXTRA_BLOCK_ID, block.id)
                putExtra(FocusConstants.EXTRA_BLOCK_START, block.startMillis)
                putExtra(FocusConstants.EXTRA_BLOCK_END, block.endMillis)
                putExtra(FocusConstants.EXTRA_TEXT, block.text)
                putExtra(FocusConstants.EXTRA_PHRASE, block.reminderPhrase)
                putExtra(FocusConstants.EXTRA_CAN_SNOOZE, canSnooze)
                putExtra(FocusConstants.EXTRA_PACKAGE, observedPackage)
                putExtra(FocusConstants.EXTRA_SHOWN_AT, shownAtMillis)
            }

        /**
         * Persist an answer: advance the occurrence's nudge memory, queue the
         * outcome (block id + outcome + time, nothing about the app), queue
         * the usage-log answer (when that log is on), and tell a live JS
         * bridge to drain the queue. Best-effort.
         */
        fun record(
            context: Context,
            block: GuardedBlock,
            outcome: FocusOutcome,
            nowMillis: Long,
            answer: NudgeAnswer,
        ) {
            try {
                val state = FocusGuardStore.readState(context, block.key)
                FocusGuardStore.writeState(
                    context,
                    block.key,
                    NudgePolicy.afterOutcome(state, outcome, nowMillis, block),
                )
                FocusGuardStore.enqueueOutcome(context, block.id, outcome, nowMillis)
                FocusGuardStore.enqueueUsage(
                    context,
                    UsageEvents.nudgeResponse(
                        block.id,
                        answer.observedPackage,
                        answer.response,
                        answer.shownAtMillis,
                        nowMillis,
                    ),
                )
                context.sendBroadcast(Intent(FocusConstants.ACTION_NUDGE_ANSWERED).setPackage(context.packageName))
            } catch (e: Exception) {
                FocusGuardStore.enqueueUsage(context, UsageEvents.nativeError("recordNudgeAnswer", e, nowMillis))
            }
        }
    }
}
