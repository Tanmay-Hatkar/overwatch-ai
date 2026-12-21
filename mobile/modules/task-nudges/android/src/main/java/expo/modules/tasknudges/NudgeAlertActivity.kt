package expo.modules.tasknudges

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup.LayoutParams
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The must-do ladder's late-day full-screen alert (ADR-0044): shown over
 * the lock screen, with the same answers as the notification. Built in code,
 * no layout resources. Every button goes through [NudgeEngine.onAction], so
 * answering here is the same as answering the notification.
 */
class NudgeAlertActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        setContentView(buildView())
    }

    private fun buildView(): LinearLayout {
        val title = intent.getStringExtra(NudgeConstants.EXTRA_TITLE) ?: "Must-do"
        val body = intent.getStringExtra(NudgeConstants.EXTRA_BODY) ?: ""
        val density = resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#1C1A17"))
            setPadding(dp(28), dp(48), dp(28), dp(48))
        }
        root.addView(TextView(this).apply {
            text = title
            setTextColor(Color.parseColor("#F97316"))
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        })
        root.addView(TextView(this).apply {
            text = body
            setTextColor(Color.WHITE)
            textSize = 26f
            gravity = Gravity.CENTER
            setPadding(0, dp(20), 0, dp(36))
        })
        fun button(label: String, action: String) = Button(this).apply {
            text = label
            textSize = 18f
            setOnClickListener { answer(action) }
            layoutParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) }
        }
        root.addView(button("Start now", NudgeNotifier.START))
        root.addView(button("Done already", NudgeNotifier.DONE))
        root.addView(button("In 1 hr", NudgeNotifier.LATER_1H))
        return root
    }

    private fun answer(action: String) {
        val answer = Intent(this, NudgeActionReceiver::class.java)
            .setAction(NudgeConstants.ACTION_BUTTON)
            .putExtras(intent)
            .putExtra(NudgeConstants.EXTRA_ACTION, action)
        NudgeEngine.onAction(this, answer)
        finish()
    }

    companion object {
        /** The full-screen intent for a ladder step. */
        fun pendingIntent(
            context: Context,
            key: String,
            commitmentId: String,
            kind: String,
            title: String,
            body: String,
            postedAt: Long,
        ): PendingIntent {
            val intent = Intent(context, NudgeAlertActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
                .putExtra(NudgeConstants.EXTRA_KEY, key)
                .putExtra(NudgeConstants.EXTRA_COMMITMENT_ID, commitmentId)
                .putExtra(NudgeConstants.EXTRA_KIND, kind)
                .putExtra(NudgeConstants.EXTRA_TITLE, title)
                .putExtra(NudgeConstants.EXTRA_BODY, body)
                .putExtra(NudgeConstants.EXTRA_POSTED_AT, postedAt)
            return PendingIntent.getActivity(
                context,
                "alert:$commitmentId".hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
