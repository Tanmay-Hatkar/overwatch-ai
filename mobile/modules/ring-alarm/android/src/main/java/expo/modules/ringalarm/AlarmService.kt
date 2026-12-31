package expo.modules.ringalarm

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** Starts, updates or ends the ringing so it matches [AlarmStore.ringing]. */
object AlarmRinger {

    fun refresh(context: Context) {
        val app = context.applicationContext
        if (AlarmStore.ringing(app).isEmpty()) {
            AlarmService.running?.end?.stopIfQuiet()
            NotificationManagerCompat.from(app).cancel(AlarmNotifier.RINGING_ID)
        } else {
            try {
                ContextCompat.startForegroundService(app, Intent(app, AlarmService::class.java))
            } catch (e: Exception) {
                // Android refused the service (not from an alarm of ours): the
                // full-screen notification still shows, and its screen rings.
                Log.w(RingConstants.TAG, "Could not start the alarm service", e)
                postAlone(app)
            }
        }
        app.sendBroadcast(Intent(RingConstants.ACTION_CLOCK_CHANGED).setPackage(app.packageName))
    }

    private fun postAlone(context: Context) {
        val alarm = AlarmStore.ringing(context).lastOrNull() ?: return
        val item = AlarmStore.items(context).find { it.id == alarm.id }
        try {
            NotificationManagerCompat.from(context).notify(AlarmNotifier.RINGING_ID, AlarmNotifier.ringing(context, alarm, item))
        } catch (e: SecurityException) {
            Log.w(RingConstants.TAG, "Notifications are off; the alarm can't be shown", e)
        }
    }
}

/**
 * Rings while any alarm is unanswered (ADR-0050): the phone's alarm sound on
 * the alarm stream, looping, and vibration.
 *
 * A foreground service, not the screen, makes the sound: with the phone
 * unlocked and in use Android shows only a heads-up notification, and it must
 * ring then too. Its type, systemExempted, is the one Android gives apps with
 * the exact-alarm permission for carrying on an alarm.
 */
class AlarmService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private val giveUp = Runnable { AlarmClock.giveUpOld(this) }
    internal val end = AlarmServiceEnd({ AlarmStore.ringing(this).isNotEmpty() }, { stopSelf(it) })
    private var sound: AlarmSound? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val alarm = AlarmStore.ringing(this).lastOrNull()
        val item = AlarmStore.items(this).find { it.id == alarm?.id }
        val notification = AlarmNotifier.ringing(this, alarm, item)
        try {
            // Android insists on this for every start, even one stopped again meanwhile.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(AlarmNotifier.RINGING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
            } else {
                startForeground(AlarmNotifier.RINGING_ID, notification)
            }
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Ringing without a foreground service", e)
        }
        end.onForeground(startId)
        val ringing = AlarmStore.ringing(this)
        if (ringing.isEmpty()) return START_NOT_STICKY
        if (sound == null) {
            holdAwake()
            sound = AlarmSound(this).also { it.start() }
        }
        handler.removeCallbacks(giveUp)
        handler.postDelayed(giveUp, AlarmPlan.giveUpDelay(ringing, System.currentTimeMillis()))
        return START_STICKY
    }

    private fun holdAwake() {
        try {
            wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hyperfocus:alarm")
                .apply { acquire((AlarmPlan.GIVE_UP_MINUTES + 1) * 60_000L) }
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not hold the phone awake", e)
        }
    }

    override fun onDestroy() {
        running = null
        handler.removeCallbacks(giveUp)
        sound?.stop()
        sound = null
        wakeLock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    companion object {
        @Volatile
        internal var running: AlarmService? = null
            private set

        /** Whether an alarm's sound is on, from the service or its stand-in, the screen. */
        @Volatile
        var isSounding = false
    }
}

/** The alarm sound (alarm stream, so silent mode doesn't mute it) and vibration, until [stop]. */
class AlarmSound(private val context: Context) {

    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var tone: ToneGenerator? = null

    fun start() {
        AlarmService.isSounding = true
        val candidates = listOf(
            RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_ALARM),
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        )
        player = candidates.filterNotNull().firstNotNullOfOrNull { play(it) }
        if (player == null) beep()
        vibrate()
    }

    private fun alarmAudio() = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    private fun play(uri: Uri): MediaPlayer? {
        val next = MediaPlayer()
        return try {
            next.setAudioAttributes(alarmAudio())
            next.setDataSource(context, uri)
            next.isLooping = true
            next.prepare()
            next.start()
            next
        } catch (e: Exception) {
            next.release()
            null
        }
    }

    /** No alarm sound could be read (its file can be locked away before the first unlock): the phone makes its own. */
    private fun beep() {
        Log.w(RingConstants.TAG, "No alarm sound could be played; beeping instead")
        try {
            tone = ToneGenerator(AudioManager.STREAM_ALARM, ToneGenerator.MAX_VOLUME).apply { startTone(ToneGenerator.TONE_SUP_RINGTONE) }
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not beep; vibrating only", e)
        }
    }

    /** Marked as an alarm: Android ignores other vibration from the background. */
    private fun vibrate() {
        try {
            val pattern = longArrayOf(0, 800, 500)
            val motor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            vibrator = motor
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                motor.vibrate(
                    VibrationEffect.createWaveform(pattern, 0),
                    VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM),
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                motor.vibrate(VibrationEffect.createWaveform(pattern, 0), alarmAudio())
            } else {
                @Suppress("DEPRECATION")
                motor.vibrate(pattern, 0, alarmAudio())
            }
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "Could not vibrate", e)
        }
    }

    fun stop() {
        AlarmService.isSounding = false
        try {
            player?.stop()
        } catch (e: Exception) {
            Log.w(RingConstants.TAG, "The alarm sound had already stopped", e)
        }
        player?.release()
        player = null
        tone?.release()
        tone = null
        vibrator?.cancel()
    }
}
