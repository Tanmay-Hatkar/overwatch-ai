package expo.modules.ringalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * The full-screen alarm (ADR-0050), over the lock screen: its time, what it is
 * for, Stop and Snooze. With several ringing it shows the newest, then the
 * next. [AlarmService] makes the sound; the screen only does if Android
 * wouldn't start that service, so it also gives up by itself.
 */
class AlarmActivity : AppCompatActivity() {

    private val handler = Handler(Looper.getMainLooper())
    private val giveUp = Runnable { AlarmClock.giveUpOld(this) }
    private var sound: AlarmSound? = null

    private val changed = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = show()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_alarm)
        ContextCompat.registerReceiver(
            this,
            changed,
            IntentFilter(RingConstants.ACTION_CLOCK_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        show()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        show()
    }

    /** Show the newest ringing alarm, or close when none is. */
    private fun show() {
        AlarmClock.giveUpOld(this)
        handler.removeCallbacks(giveUp)
        val ringing = AlarmStore.ringing(this)
        val alarm = ringing.lastOrNull()
        if (alarm == null) {
            finish()
            return
        }
        handler.postDelayed(giveUp, AlarmPlan.giveUpDelay(ringing, System.currentTimeMillis()))
        findViewById<TextView>(R.id.alarmTime).text = AlarmNotifier.clock(this, alarm.sinceMillis)
        findViewById<TextView>(R.id.alarmText).text = 
            AlarmNotifier.title(this, AlarmStore.items(this).find { it.id == alarm.id })
        findViewById<Button>(R.id.alarmStop).setOnClickListener { AlarmClock.stop(this, alarm.id) }
        findViewById<Button>(R.id.alarmSnooze).apply {
            text = "Snooze ${AlarmPlan.SNOOZE_MINUTES} min"
            setOnClickListener { AlarmClock.snooze(this@AlarmActivity, alarm.id) }
        }
        if (!AlarmService.isSounding) window.decorView.postDelayed(::soundIfSilent, SERVICE_GRACE_MS)
    }

    private fun soundIfSilent() {
        if (isDestroyed || AlarmService.isSounding || AlarmStore.ringing(this).isEmpty()) return
        sound = AlarmSound(this).also { it.start() }
    }

    override fun onDestroy() {
        unregisterReceiver(changed)
        handler.removeCallbacks(giveUp)
        sound?.stop()
        super.onDestroy()
    }

    companion object {
        /** How long the service gets to start ringing before the screen does it instead. */
        private const val SERVICE_GRACE_MS = 1_500L

        fun intent(context: Context): Intent = Intent(context, AlarmActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    }
}
