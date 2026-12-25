package io.github.lnikons.rusty

import android.annotation.SuppressLint
import android.app.Application
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONObject
import java.util.concurrent.Executors

const val TAG = "RustY"

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Core.app = this
        Now.load(this)
        // After a crash or a kill the widgets may still show a song as playing.
        Widgets.refresh(this)
        Widgets.previews(this)
    }
}

/**
 * Keeps the two web views alive for as long as the process lives, with or without a window:
 * `ui` holds our interface and the queue, `engine` is the official music.youtube.com page that plays the music.
 */
@SuppressLint("StaticFieldLeak") // Both views are created with the application context.
object Core {
    lateinit var app: App
    val main = Handler(Looper.getMainLooper())
    val io = Executors.newFixedThreadPool(4)

    var ui: Ui? = null
        private set
    var engine: Engine? = null
        private set
    var activity: MainActivity? = null

    private var uiReady = false
    private val pending = mutableListOf<Pair<String, String>>()

    fun start() {
        if (ui != null) return
        engine = Engine(app)
        ui = Ui(app)
    }

    fun onUiReady() {
        uiReady = true
        pending.forEach { (cmd, arg) -> command(cmd, arg) }
        pending.clear()
    }

    /** Runs a command in the interface, which owns the queue. Waits for a cold start when needed. */
    fun command(cmd: String, arg: String = "null") {
        start()
        if (uiReady) ui?.emit("android", """{"cmd":${JSONObject.quote(cmd)},"arg":$arg}""") else pending += cmd to arg
    }

    /** The page's process died (memory pressure, a crash): start over, paused, instead of showing a dead screen. */
    fun restart() {
        Log.w(TAG, "web view process is gone, restarting it")
        val window = activity
        uiReady = false
        window?.detach()
        ui?.destroy()
        engine?.destroy()
        ui = null
        engine = null
        Now.update(Now.state.copy(playing = false, loading = false))
        if (window != null) window.attach()
    }

    fun service(action: String) = Intent(app, PlaybackService::class.java).setAction(action)
}
