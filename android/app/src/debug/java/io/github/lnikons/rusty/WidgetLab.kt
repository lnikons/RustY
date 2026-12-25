package io.github.lnikons.rusty

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.util.SizeF
import android.view.Gravity
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.concurrent.thread

/** `adb shell am start -n …/.WidgetLab --es kind SHELF --es state playing --es sizes 344x80,344x190` */
class WidgetLab : Activity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val dp = resources.displayMetrics.density
        val flow = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setBackgroundColor(if (resources.configuration.isNightModeActive) 0xff30465c.toInt() else 0xff9db8cf.toInt()) }
        setContentView(flow)
        window.insetsController?.hide(WindowInsets.Type.systemBars())
        val kind = Kind.valueOf(intent.getStringExtra("kind") ?: "ROW")
        val s = Now.state
        val long = "Пісня з надзвичайно довгою назвою, яка ніколи не вміститься в один рядок (Live at Kyiv 2026)"
        val state = when (val n = intent.getStringExtra("state") ?: "playing") {
            "playing" -> s.copy(playing = true, loading = false)
            "long" -> s.copy(playing = false, title = long, artist = "Виконавець з довгим ім’ям, Інший виконавець та їхні друзі", liked = true)
            "nocover" -> s.copy(playing = false, image = "")
            "loading" -> s.copy(loading = true)
            "empty" -> NowState(loggedIn = false, lang = s.lang)
            "out" -> s.copy(loggedIn = false, playing = false)
            else -> s.also { check(n == "saved" || n == "attention") }
        }
        val name = intent.getStringExtra("state")
        val sizes = (intent.getStringExtra("sizes") ?: "344x80").split(",").map { it.split("x").let { (w, h) -> SizeF(w.toFloat(), h.toFloat()) } }
        thread {
            val make = { Widgets.Look(this, state, attention = name == "attention", waking = false, recent = if (name == "empty") emptyList() else Now.recent, shelf = if (name == "empty") emptyList() else Now.shelf) }
            make().let { l -> sizes.forEach { Widgets.build(l, kind, it.width, it.height) }; l.missing.toSet().forEach { runCatching { Covers.bytes(this, it) } } }
            val look = make()
            runOnUiThread {
                var line: LinearLayout? = null
                var used = 0f
                for (z in sizes) {
                    if (line == null || used + z.width > 384) { line = LinearLayout(this).also { flow.addView(it) }; used = 0f }
                    used += z.width + 8
                    val box = FrameLayout(this)
                    line.addView(box, LinearLayout.LayoutParams((z.width * dp).toInt(), (z.height * dp).toInt()).apply { setMargins((4 * dp).toInt(), (5 * dp).toInt(), (4 * dp).toInt(), (5 * dp).toInt()) })
                    runCatching { box.addView(Widgets.build(look, kind, z.width, z.height).apply(this, box)) }.onFailure { e -> box.addView(TextView(this).apply { setTextColor(Color.RED); text = e.toString() }) }
                }
            }
        }
    }
}
