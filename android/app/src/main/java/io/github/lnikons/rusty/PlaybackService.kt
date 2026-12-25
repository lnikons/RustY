package io.github.lnikons.rusty

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Bundle
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import android.view.KeyEvent

/** Keeps music going without a window and gives Android something to control: notification, lock screen, headphones. */
class PlaybackService : Service() {
    private lateinit var session: MediaSession
    private lateinit var wake: PowerManager.WakeLock
    private lateinit var wifi: WifiManager.WifiLock
    private var art: Pair<String, Bitmap?> = "" to null
    private var shown = listOf<Any?>()

    /** Headphones were unplugged or Bluetooth went away: don't start shouting from the speaker. */
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { if (Now.state.active) Core.command("pause") }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        self = this
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.channel), NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
        )
        session = MediaSession(this, "RustY").apply {
            setCallback(Buttons)
            setSessionActivity(open())
            setMediaButtonBroadcastReceiver(ComponentName(this@PlaybackService, MediaButtonReceiver::class.java))
            isActive = true
        }
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RustY:play").apply { setReferenceCounted(false) }
        @Suppress("DEPRECATION")
        wifi = applicationContext.getSystemService(WifiManager::class.java).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "RustY:play").apply { setReferenceCounted(false) }
        registerReceiver(unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        Network.watch(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            // Android brought the service back after killing the app: the music is gone, so say that instead of "playing".
            Widgets.refresh(this)
            stopSelf()
            return START_NOT_STICKY
        }
        if (!foreground()) return START_NOT_STICKY
        val action = intent.action
        if (action != null && action != SYNC) {
            Core.start()
            if (action == TOGGLE && !Now.state.active || action == NEXT || action == PREV || action == PLAY_TILE) Now.wake(true)
            Core.command(action, intent.getStringExtra(TILE) ?: "null")
        }
        refresh()
        return START_STICKY
    }

    private fun foreground(): Boolean = try {
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        Core.main.removeCallbacks(rest)
        true
    } catch (e: ForegroundServiceStartNotAllowedException) {
        Log.w(TAG, "not allowed to start in the background", e)
        stopSelf()
        false
    }

    /** Paused for long enough: let the phone rest. The widget and the headphones' button can start it again. */
    private val rest = Runnable { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() }

    private fun refresh() {
        val s = Now.state
        val moving = s.active || Now.waking
        if (moving) {
            wake.acquire(20 * 60_000L)
            wifi.acquire()
            Core.main.removeCallbacks(rest)
        } else {
            wake.release()
            wifi.release()
            Core.main.removeCallbacks(rest)
            Core.main.postDelayed(rest, REST)
        }
        session.setPlaybackState(playbackState(s))
        if (art.first != s.image) {
            art = s.image to null
            if (s.image.isNotEmpty()) Core.io.execute {
                val b = Covers.square(this, Rules.sized(s.image, 544), 544)
                Core.main.post { if (self === this && art.first == s.image) { art = s.image to b; shown = listOf(); refresh() } }
            }
        }
        val looks = listOf(s.id, s.title, s.artist, s.active, s.liked, s.duration, s.ad, art.second != null, s.lang)
        if (looks == shown) return
        shown = looks
        session.setMetadata(MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, s.id)
            .putString(MediaMetadata.METADATA_KEY_TITLE, s.title.ifEmpty { "RustY" })
            .putString(MediaMetadata.METADATA_KEY_ARTIST, if (s.ad) Widgets.text(this).getString(R.string.ad) else s.artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, if (s.ad || s.duration <= 0) -1 else (s.duration * 1000).toLong())
            .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art.second)
            .build())
        getSystemService(NotificationManager::class.java).notify(1, notification())
    }

    private fun playbackState(s: NowState): PlaybackState {
        val t = Widgets.text(this)
        val state = when { s.loading || Now.waking -> PlaybackState.STATE_BUFFERING; s.playing -> PlaybackState.STATE_PLAYING; else -> PlaybackState.STATE_PAUSED }
        var can = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP
        if (!s.ad && s.duration > 0) can = can or PlaybackState.ACTION_SEEK_TO
        return PlaybackState.Builder().setActions(can)
            .setState(state, (s.time * 1000).toLong(), if (s.playing && !s.loading) 1f else 0f, s.at)
            .addCustomAction(LIKE, t.getString(if (s.liked) R.string.unlike else R.string.like), if (s.liked) R.drawable.ic_heart_fill else R.drawable.ic_heart)
            .build()
    }

    private fun open() = PendingIntent.getActivity(this, 0, MainActivity.intent(this, "\"now\""), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun notification(): Notification {
        val s = Now.state
        val t = Widgets.text(this)
        val act = { icon: Int, label: Int, action: String ->
            Notification.Action.Builder(Icon.createWithResource(this, icon), t.getString(label), pending(this, action)).build()
        }
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_status)
            .setContentTitle(s.title.ifEmpty { "RustY" })
            .setContentText(if (s.ad) t.getString(R.string.ad) else s.artist)
            .setLargeIcon(art.second)
            .setContentIntent(open())
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(s.active)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(act(R.drawable.ic_prev, R.string.prev, PREV))
            .addAction(if (s.active) act(R.drawable.ic_pause, R.string.pause, TOGGLE) else act(R.drawable.ic_play, R.string.play, TOGGLE))
            .addAction(act(R.drawable.ic_next, R.string.next, NEXT))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
    }

    /** Swiped away from recent apps: music that plays keeps playing, a paused player goes away. */
    override fun onTaskRemoved(rootIntent: Intent?) { if (!Now.state.active && !Now.waking) rest.run() }

    override fun onDestroy() {
        self = null
        Core.main.removeCallbacks(rest)
        unregisterReceiver(unplugged)
        wake.release()
        wifi.release()
        session.release()
        super.onDestroy()
    }

    private object Buttons : MediaSession.Callback() {
        override fun onPlay() { Now.wake(true); Core.command("play") }
        override fun onPause() = Core.command("pause")
        override fun onStop() = Core.command("pause")
        override fun onSkipToNext() = Core.command(NEXT)
        override fun onSkipToPrevious() = Core.command(PREV)
        override fun onSeekTo(pos: Long) = Core.command("seek", (pos / 1000.0).toString())
        override fun onCustomAction(action: String, extras: Bundle?) = Core.command(action)
    }

    companion object {
        private const val CHANNEL = "playback"
        private const val REST = 15 * 60_000L
        private const val SYNC = "sync"
        const val TOGGLE = "toggle"
        const val NEXT = "next"
        const val PREV = "prev"
        const val LIKE = "like"
        const val PLAY_TILE = "tile"
        const val TILE = "tile"
        private var self: PlaybackService? = null

        /** The state changed: show it, and start the service when music starts. */
        fun sync() {
            self?.let { return it.refresh() }
            if (!Now.state.active) return
            runCatching { Core.app.startForegroundService(Core.service(SYNC)) }.onFailure { Log.w(TAG, "service not started", it) }
        }

        fun pending(c: Context, action: String): PendingIntent =
            PendingIntent.getForegroundService(c, action.hashCode(), Intent(c, PlaybackService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}

/** The headphones' button when RustY isn't running. */
class MediaButtonReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        @Suppress("DEPRECATION")
        val key = i.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return
        if (i.action != Intent.ACTION_MEDIA_BUTTON || key.action != KeyEvent.ACTION_DOWN || Now.state.empty) return
        val action = when (key.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> PlaybackService.TOGGLE
            KeyEvent.KEYCODE_MEDIA_NEXT -> PlaybackService.NEXT
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> PlaybackService.PREV
            else -> return
        }
        runCatching { c.startForegroundService(Core.service(action)) }.onFailure { Log.w(TAG, "service not started", it) }
    }
}
