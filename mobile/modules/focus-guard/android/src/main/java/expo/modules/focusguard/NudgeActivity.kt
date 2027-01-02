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
 * Shows the person's own words and how long is left ([NudgeContent]), in the
 * app's colours for light and dark, and these choices:
 *  - Go back -> outcome went_back; leaves for the home screen.
 *  - Move it -> planned blocks only, never a running session (ADR-0054);
 *               outcome moved; opens Hyperfocus, where JS opens the block's
 *               edit sheet so the user can pick a new time.
 *  - Take 5 minutes -> outcome snoozed; quiet for five minutes, offered
 *               once per block occurrence.
 * Back, Home, or leaving the screen any other way counts as dismissed.
 * The usage log (ADR-0036) tells those apart: Back is "dismissed", leaving
 * without choosing (Home, screen off) is "ignored".
 *
 * It counts as shown only once it is on screen ([onResume]): some phones hold
 * it back and open it later inside Hyperfocus, where it just closes (ADR-0047).
 *
 * Each answer goes through [record]: update the nudge memory, queue the
 * outcome for JS to POST /focus/events, queue the usage-log answer with
 * its time to respond, and signal a live JS bridge. During a session, the
 * popup appearing counts as a drift and Go back as coming back (ADR-0054).
 */
class NudgeActivity : AppCompatActivity() {

    private var answered = false

    /** When this nudge appeared (epoch ms); 0 until it is on screen. */
    private var shownAtMillis = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        shownAtMillis = savedInstanceState?.getLong(STATE_SHOWN_AT) ?: 0L
        if (shownAtMillis == 0L && !isPending(intent)) {
            finish()
            return
        }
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
        if (!isPending(intent)) return
        setIntent(intent)
        answered = false
        shownAtMillis = 0L
        bind(intent)
    }

    override fun onResume() {
        super.onResume()
        if (shownAtMillis != 0L || isFinishing) return
        if (FocusGuardService.launches.appeared(launchToken(intent))) recordShown() else finish()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putLong(STATE_SHOWN_AT, shownAtMillis)
    }

    override fun onStop() {
        super.onStop()
        // Home, recents, screen off: the user left without choosing.
        if (shownAtMillis != 0L && !answered && !isChangingConfigurations) answer(FocusOutcome.DISMISSED, RESPONSE_IGNORED)
    }

    private fun launchToken(intent: Intent): Long = intent.getLongExtra(FocusConstants.EXTRA_LAUNCH_TOKEN, 0L)

    private fun isPending(intent: Intent): Boolean = FocusGuardService.launches.isPending(launchToken(intent))

    /** The nudge is on screen: start its quiet time, and note that the phone lets it through. */
    private fun recordShown() {
        shownAtMillis = System.currentTimeMillis()
        val block = blockOf(intent) ?: return
        val state = FocusGuardStore.readState(this, block.key)
        FocusGuardStore.writeState(this, block.key, NudgePolicy.afterShown(state, shownAtMillis))
        FocusGuardStore.setPopupBlockedAt(this, 0L)
        if (block.session) FocusGuardStore.countSession(this, block.key) { it.drifted() }
        FocusGuardStore.enqueueUsage(
            this,
            UsageEvents.nudgeShown(
                block.id,
                intent.getStringExtra(FocusConstants.EXTRA_PACKAGE).orEmpty(),
                intent.getBooleanExtra(FocusConstants.EXTRA_CAN_SNOOZE, false),
                shownAtMillis,
            ),
        )
    }

    /** The block [intent] is about, or null when it names none. */
    private fun blockOf(intent: Intent): GuardedBlock? {
        val id = intent.getStringExtra(FocusConstants.EXTRA_BLOCK_ID) ?: return null
        return GuardedBlock(
            id = id,
            text = intent.getStringExtra(FocusConstants.EXTRA_TEXT).orEmpty(),
            reminderPhrase = intent.getStringExtra(FocusConstants.EXTRA_PHRASE),
            startMillis = intent.getLongExtra(FocusConstants.EXTRA_BLOCK_START, 0L),
            endMillis = intent.getLongExtra(FocusConstants.EXTRA_BLOCK_END, 0L),
            session = intent.getBooleanExtra(FocusConstants.EXTRA_SESSION, false),
            countUp = intent.getBooleanExtra(FocusConstants.EXTRA_COUNT_UP, false),
        )
    }

    private fun bind(intent: Intent) {
        val block = blockOf(intent) ?: return
        val content = contentFor(block)

        findViewById<TextView>(R.id.nudgeEyebrow).visibility = if (content.saidByUser) View.VISIBLE else View.GONE
        findViewById<TextView>(R.id.nudgeTitle).apply {
            text = content.title
            // What the person typed is shown in full; the screen scrolls.
            if (content.saidByUser) maxLines = Int.MAX_VALUE
        }
        findViewById<TextView>(R.id.nudgeDetail).text = content.detail
        findViewById<Button>(R.id.nudgeGoBack).setOnClickListener { answer(FocusOutcome.WENT_BACK) }
        findViewById<Button>(R.id.nudgeMove).apply {
            visibility = if (block.session) View.GONE else View.VISIBLE
            setOnClickListener { answer(FocusOutcome.MOVED) }
        }
        findViewById<Button>(R.id.nudgeSnooze).apply {
            val canSnooze = intent.getBooleanExtra(FocusConstants.EXTRA_CAN_SNOOZE, false)
            visibility = if (canSnooze) View.VISIBLE else View.GONE
            setOnClickListener { answer(FocusOutcome.SNOOZED) }
        }
    }

    private fun contentFor(block: GuardedBlock): NudgeContent {
        val fallback = getString(R.string.focus_guard_label)
        if (!block.session) {
            val until = DateFormat.getTimeFormat(this).format(Date(block.endMillis))
            return NudgeContent.planned(block, getString(R.string.focus_guard_until, until), fallback)
        }
        if (block.countUp) return NudgeContent.session(block, getString(R.string.focus_guard_count_up), fallback)
        val left = NudgeContent.minutesLeft(block, System.currentTimeMillis())
        return NudgeContent.session(block, resources.getQuantityString(R.plurals.focus_guard_minutes_left, left, left), fallback)
    }

    private fun answer(outcome: FocusOutcome, response: String = outcome.wire) {
        if (answered) return
        answered = true
        val block = blockOf(intent) ?: run {
            finish()
            return
        }
        record(
            this,
            block,
            outcome,
            System.currentTimeMillis(),
            NudgeAnswer(
                response = response,
                observedPackage = intent.getStringExtra(FocusConstants.EXTRA_PACKAGE),
                shownAtMillis = shownAtMillis,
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

        private const val STATE_SHOWN_AT = "shownAt"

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
            launchToken: Long,
        ): Intent =
            Intent(context, NudgeActivity::class.java).apply {
                flags = FocusGuardService.NUDGE_FLAGS
                putExtra(FocusConstants.EXTRA_BLOCK_ID, block.id)
                putExtra(FocusConstants.EXTRA_BLOCK_START, block.startMillis)
                putExtra(FocusConstants.EXTRA_BLOCK_END, block.endMillis)
                putExtra(FocusConstants.EXTRA_TEXT, block.text)
                putExtra(FocusConstants.EXTRA_PHRASE, block.reminderPhrase)
                putExtra(FocusConstants.EXTRA_SESSION, block.session)
                putExtra(FocusConstants.EXTRA_COUNT_UP, block.countUp)
                putExtra(FocusConstants.EXTRA_CAN_SNOOZE, canSnooze)
                putExtra(FocusConstants.EXTRA_PACKAGE, observedPackage)
                putExtra(FocusConstants.EXTRA_LAUNCH_TOKEN, launchToken)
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
                if (block.session && outcome == FocusOutcome.WENT_BACK) {
                    FocusGuardStore.countSession(context, block.key) { it.returned() }
                }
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
