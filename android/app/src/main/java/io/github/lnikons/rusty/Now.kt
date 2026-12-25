package io.github.lnikons.rusty

import android.content.Context
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject

/** What is playing, as the interface last reported it. Survives restarts, so widgets have something to show right away. */
data class NowState(
    val id: String = "", val title: String = "", val artist: String = "", val image: String = "",
    val playing: Boolean = false, val loading: Boolean = false, val ad: Boolean = false, val liked: Boolean = false,
    val time: Double = 0.0, val duration: Double = 0.0, val next: Boolean = false,
    val loggedIn: Boolean? = null, val lang: String = "",
    val at: Long = SystemClock.elapsedRealtime(),
) {
    val empty get() = id.isEmpty()
    val active get() = playing || loading
    /** Everything a widget draws: position reports alone must not redraw them. */
    fun looks() = listOf(id, title, artist, image, playing, loading, ad, liked, loggedIn, lang)
}

/** A tile on a widget: a playlist, an album, a mix or a song. `raw` goes back to the interface as it came. */
data class Tile(val title: String, val image: String, val round: Boolean, val heart: Boolean, val raw: String)

object Now {
    var state = NowState()
        private set
    var recent = listOf<Tile>()
        private set
    var shelf = listOf<Tile>()
        private set
    /** A widget button was pressed and the player is still waking up. */
    var waking = false
        private set
    /** Playing needs something only the app's window can show. */
    var attention = false
        private set

    private fun prefs(c: Context) = c.getSharedPreferences("now", Context.MODE_PRIVATE)

    fun load(c: Context) {
        val p = prefs(c)
        runCatching {
            val j = JSONObject(p.getString("state", "{}")!!)
            // Nothing plays in a process that has just started.
            state = read(j).copy(playing = false, loading = false, ad = false)
        }
        recent = tiles(p.getString("recent", "[]")!!)
        shelf = tiles(p.getString("shelf", "[]")!!)
    }

    private fun read(j: JSONObject) = NowState(
        j.optString("id"), j.optString("title"), j.optString("artist"), j.optString("image"),
        j.optBoolean("playing"), j.optBoolean("loading"), j.optBoolean("ad"), j.optBoolean("liked"),
        j.optDouble("time", 0.0), j.optDouble("duration", 0.0), j.optBoolean("next"),
        if (j.isNull("loggedIn")) state.loggedIn else j.optBoolean("loggedIn"), j.optString("lang"),
    )

    private fun tiles(json: String): List<Tile> = runCatching {
        val a = JSONArray(json)
        (0 until minOf(a.length(), 10)).map { i ->
            val o = a.getJSONObject(i)
            Tile(o.optString("title"), o.optString("image"), o.optBoolean("round"), o.optBoolean("heart"), o.toString())
        }
    }.getOrDefault(emptyList())

    fun fromUi(json: JSONObject) {
        val s = read(json)
        // "Paused" right after a question from the site doesn't answer the question.
        if (s.active) attention = false
        update(s)
        prefs(Core.app).edit().putString("state", json.toString()).apply()
    }

    fun update(s: NowState) {
        val changed = s.looks() != state.looks() || waking && s.active
        state = s
        if (s.active) wake(false)
        PlaybackService.sync()
        if (changed) Widgets.refresh(Core.app)
    }

    fun tilesFromUi(json: JSONObject) {
        val r = json.optJSONArray("recent")?.toString() ?: "[]"
        val s = json.optJSONArray("shelf")?.toString() ?: "[]"
        prefs(Core.app).edit().putString("recent", r).putString("shelf", s).apply()
        recent = tiles(r)
        shelf = tiles(s)
        Widgets.refresh(Core.app)
    }

    private val giveUp = Runnable { needsApp() }
    fun wake(on: Boolean) {
        Core.main.removeCallbacks(giveUp)
        if (on) Core.main.postDelayed(giveUp, 40_000)
        if (waking == on) return
        waking = on
        if (on) attention = false
        Widgets.refresh(Core.app)
    }

    /** The user is in the app now and sees whatever it asks. */
    fun seen() {
        if (!attention) return
        attention = false
        Widgets.refresh(Core.app)
    }

    /** The player could not start by itself (a cookie question, no connection): the widget asks to open the app. */
    fun needsApp() {
        Core.main.removeCallbacks(giveUp)
        waking = false
        attention = true
        Widgets.refresh(Core.app)
    }
}
