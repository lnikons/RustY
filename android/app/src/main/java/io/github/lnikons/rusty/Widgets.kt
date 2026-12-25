package io.github.lnikons.rusty

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.util.TypedValue.COMPLEX_UNIT_DIP
import android.view.View
import android.widget.RemoteViews
import java.util.Locale
import java.util.concurrent.Executors

/** One line in the color of the cover, like Spotify's classic widget. */
class RowWidget : Widget(Kind.ROW)
/** Player on top, playlists below (they open in the app), like Spotify's current widget. */
class ShelfWidget : Widget(Kind.SHELF)
/** What plays and what played recently (a tap plays it), in the phone's colors, like YouTube Music's "Recently played". */
class RecentWidget : Widget(Kind.RECENT)
/** A round cover with two buttons, like YouTube Music's turntable. */
class DiscWidget : Widget(Kind.DISC)

enum class Kind(val type: Class<*>) { ROW(RowWidget::class.java), SHELF(ShelfWidget::class.java), RECENT(RecentWidget::class.java), DISC(DiscWidget::class.java) }

abstract class Widget(private val kind: Kind) : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) = Widgets.draw(c, listOf(kind))
    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, options: Bundle) = Widgets.draw(c, listOf(kind))
}

object Widgets {
    /** Drawing reads pictures from disk and the network, one drawing after another. */
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var turn = 0

    fun refresh(c: Context) = draw(c, Kind.entries)

    /** Texts in the language chosen in RustY, which may differ from the phone's. */
    fun text(c: Context): Context {
        val lang = Now.state.lang.ifEmpty { return c }
        return c.createConfigurationContext(Configuration(c.resources.configuration).apply { setLocale(Locale.forLanguageTag(lang)) })
    }

    fun pin(c: Context, name: String): Boolean {
        val kind = Kind.entries.first { it.name.equals(name, true) }
        val m = AppWidgetManager.getInstance(c)
        return m.isRequestPinAppWidgetSupported && m.requestPinAppWidget(ComponentName(c, kind.type), null, null)
    }

    fun draw(context: Context, kinds: List<Kind>) {
        val c = context.applicationContext
        if (kinds.size > 1) turn++
        val my = turn
        worker.execute {
            val m = AppWidgetManager.getInstance(c)
            val placed = kinds.associateWith { m.getAppWidgetIds(ComponentName(c, it.type)) }.filterValues { it.isNotEmpty() }
            if (placed.isEmpty() || my != turn) return@execute
            val look = Look(c)
            // The text and the buttons first; pictures that are not on the phone yet follow. An old cover is never shown with a new title.
            show(c, m, placed, look)
            if (look.missing.isEmpty()) return@execute
            look.missing.toSet().forEach { url -> if (my == turn) runCatching { Covers.bytes(c, url) } }
            if (my == turn) show(c, m, placed, Look(c))
        }
    }

    private fun show(c: Context, m: AppWidgetManager, placed: Map<Kind, IntArray>, look: Look) {
        for ((kind, ids) in placed) for (id in ids) runCatching {
            val views = sizes(m.getAppWidgetOptions(id)).associateWith { build(look, kind, it.width, it.height) }
            m.updateAppWidget(id, RemoteViews(views))
        }.onFailure { Log.w(TAG, "widget $kind", it) }
    }

    /** The exact sizes the home screen gives (portrait and landscape). */
    private fun sizes(o: Bundle): List<SizeF> {
        @Suppress("DEPRECATION")
        val exact = o.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)?.filter { it.width > 0 && it.height > 0 }
        if (!exact.isNullOrEmpty()) return exact.distinct().take(8)
        val f = { k: String -> o.getInt(k, 0).toFloat() }
        val list = listOf(
            SizeF(f(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), f(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)),
            SizeF(f(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH), f(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)),
        ).filter { it.width > 0 && it.height > 0 }.distinct()
        return list.ifEmpty { listOf(SizeF(320f, 110f)) }
    }

    /** Everything one drawing needs, read once. */
    class Look(val c: Context, val s: NowState = Now.state, val waking: Boolean = Now.waking, val attention: Boolean = Now.attention, val recent: List<Tile> = Now.recent, val shelf: List<Tile> = Now.shelf, sample: Bitmap? = null) {
        val t = text(c)
        val missing = mutableListOf<String>()
        private val pics = HashMap<String, Bitmap?>()
        fun pic(url: String, px: Int): Bitmap? {
            if (url.isEmpty()) return null
            val sized = Rules.sized(url, 360)
            if (!Covers.saved(c, sized)) { if (Rules.imageAllowed(sized)) missing += sized; return null }
            return pics.getOrPut("$px$sized") { Covers.square(c, sized, px) }
        }
        val cover: Bitmap? = sample ?: pic(s.image, 360)
        val tint: Int? = cover?.let(::coverColor)
        val disc: Bitmap? by lazy { cover?.let(::record) }
    }

    private class Paints(val bg: Int, val tile: Int, val text: Int, val text2: Int, val acc: Int, val on: Int)
    private val my = Paints(R.color.my_bg, R.color.my_tile, R.color.my_text, R.color.my_text2, R.color.my_acc, R.color.my_on)
    private val ru = Paints(R.color.ru_bg, R.color.ru_tile, R.color.ru_text, R.color.ru_text2, R.color.ru_acc, R.color.ru_on)

    /** What fits: decided from the exact size in dp. */
    data class Plan(val pad: Int, val art: Int, val big: Boolean, val words: Boolean, val buttons: Set<Int>, val columns: Int, val rows: Int, val tile: Int, val names: Boolean)

    fun plan(kind: Kind, w: Float, h: Float): Plan {
        val low = h < 76
        val pad = if (low) 6 else 12
        val inner = w - 2 * pad
        val tall = kind != Kind.ROW && h >= 124
        val art = if (tall) 56 else (h - 2 * pad).toInt().coerceIn(28, 84).coerceAtMost((inner - 52).toInt().coerceAtLeast(28))
        // A narrow and tall widget: the cover on top, the title and "play" under it.
        val narrow = kind != Kind.ROW && w < 200 && tall
        if (narrow) return Plan(pad, 0, true, inner - 52 >= 48, setOf(R.id.play), 0, 0, 0, false)
        val forWords = inner - art - 12 - 52
        val buttons = mutableSetOf(R.id.play)
        var left = forWords - 60
        val extra = if (kind == Kind.RECENT) listOf(R.id.like, R.id.next) else listOf(R.id.next, R.id.prev)
        for (b in extra) if (left >= 44) { buttons += b; left -= 44 }
        if (kind == Kind.SHELF && w >= 400) buttons += R.id.like
        var room = h - 2 * pad - art
        var columns = 0; var rows = 0; var tile = 0; var names = false; var big = false
        if (tall) {
            columns = ((inner + 8) / 76).toInt().coerceIn(2, 5)
            val cell = (inner / columns - 8).toInt()
            if (room >= 300 || kind == Kind.RECENT && room >= 220) { big = true; room -= if (room >= 340) 170 else 120 }
            tile = (room - 10).toInt().coerceAtMost(cell)
            names = room - 10 >= tile.coerceAtMost(64) + 20
            if (names) tile = (room - 30).toInt().coerceAtMost(cell)
            if (room >= 2 * (cell + 28)) { rows = 2; tile = cell } else if (tile >= 36) rows = 1
            if (rows == 0) columns = 0
        }
        return Plan(pad, art, big, forWords >= 48, buttons, columns, rows, tile, names)
    }

    fun build(l: Look, kind: Kind, w: Float, h: Float): RemoteViews {
        if (kind == Kind.DISC) return disc(l, minOf(w, h))
        val v = RemoteViews(l.c.packageName, R.layout.w_card)
        val p = plan(kind, w, h)
        val dp = l.c.resources.displayMetrics.density
        val paint = if (kind == Kind.RECENT) my else ru
        val tint = l.tint.takeIf { kind == Kind.ROW && !l.s.empty }
        val pad = (p.pad * dp).toInt()
        v.setViewPadding(android.R.id.background, pad, pad, pad, pad)
        if (tint != null) v.setColorStateList(android.R.id.background, "setBackgroundTintList", android.content.res.ColorStateList.valueOf(tint))
        else v.setColorStateList(android.R.id.background, "setBackgroundTintList", paint.bg)

        val color = { id: Int, res: Int, own: Int -> if (tint != null) v.setColorInt(id, "setTextColor", own, own) else v.setColor(id, "setTextColor", res) }
        color(R.id.title, paint.text, Color.WHITE)
        color(R.id.artist, paint.text2, 0xffe2e6e4.toInt())

        // Cover
        v.setViewVisibility(R.id.bigbox, if (p.big) View.VISIBLE else View.GONE)
        v.setViewVisibility(R.id.art, if (p.art > 0 && !p.big) View.VISIBLE else View.GONE)
        v.setViewLayoutWidth(R.id.art, p.art.toFloat(), COMPLEX_UNIT_DIP)
        v.setViewLayoutHeight(R.id.art, p.art.toFloat(), COMPLEX_UNIT_DIP)
        v.setViewLayoutMargin(R.id.art, RemoteViews.MARGIN_END, if (p.words) 12f else 0f, COMPLEX_UNIT_DIP)
        picture(v, R.id.art, l.cover, if (tint == null) paint else null, (p.art * dp).toInt())
        l.cover?.let { v.setImageViewBitmap(R.id.big, it) }
        v.setViewVisibility(R.id.big, if (l.cover == null) View.GONE else View.VISIBLE)
        v.setColor(R.id.bignone, "setColorFilter", paint.text2)
        v.setColorStateList(R.id.bigbox, "setBackgroundTintList", paint.tile)

        // A low widget has no room for the full circle.
        val circle = (h - 2 * p.pad).coerceIn(36f, 48f)
        v.setViewLayoutWidth(R.id.playbox, circle, COMPLEX_UNIT_DIP)
        v.setViewLayoutHeight(R.id.playbox, circle, COMPLEX_UNIT_DIP)

        // Words
        v.setViewVisibility(R.id.words, if (p.words) View.VISIBLE else View.INVISIBLE)
        val (title, sub) = words(l)
        v.setTextViewText(R.id.title, title)
        v.setTextViewText(R.id.artist, sub)
        v.setInt(R.id.title, "setMaxLines", if (p.art == 0 && l.s.empty) 2 else 1)
        v.setViewLayoutMargin(R.id.words, RemoteViews.MARGIN_END, if (p.buttons.any { it == R.id.like || it == R.id.prev } && !l.s.empty && !l.attention) 0f else 8f, COMPLEX_UNIT_DIP)

        // Buttons
        for (id in listOf(R.id.like, R.id.prev, R.id.next)) {
            v.setViewVisibility(id, if (id in p.buttons && !l.s.empty && !l.attention) View.VISIBLE else View.GONE)
            if (tint != null) v.setColorInt(id, "setColorFilter", Color.WHITE, Color.WHITE) else v.setColor(id, "setColorFilter", if (id == R.id.like && l.s.liked) paint.acc else paint.text)
        }
        if (tint != null) {
            for (id in listOf(R.id.play, R.id.wait)) v.setColorStateList(id, "setBackgroundTintList", android.content.res.ColorStateList.valueOf(Color.WHITE))
            v.setColorInt(R.id.play, "setColorFilter", tint, tint)
            v.setColorStateList(R.id.wait, "setIndeterminateTintList", android.content.res.ColorStateList.valueOf(tint))
        } else {
            for (id in listOf(R.id.play, R.id.wait)) v.setColorStateList(id, "setBackgroundTintList", paint.acc)
            v.setColor(R.id.play, "setColorFilter", paint.on)
            v.setColorStateList(R.id.wait, "setIndeterminateTintList", paint.on)
        }
        controls(v, l)
        for (id in listOf(R.id.art, R.id.bigbox, R.id.words, android.R.id.background)) v.setOnClickPendingIntent(id, open(l.c, 1, if (l.s.empty) null else "\"now\""))

        tiles(v, l, kind, p, paint)
        return v
    }

    private fun words(l: Look): Pair<String, String> = when {
        l.attention -> l.s.title.ifEmpty { "RustY" } to l.t.getString(R.string.attention)
        l.s.empty -> l.t.getString(R.string.nothing) to l.t.getString(R.string.nothing_hint)
        l.s.ad -> l.s.title to l.t.getString(R.string.ad)
        else -> l.s.title to l.s.artist
    }

    private fun picture(v: RemoteViews, id: Int, b: Bitmap?, paint: Paints?, size: Int) {
        val gap = if (b == null) size * 3 / 10 else 0
        v.setViewPadding(id, gap, gap, gap, gap)
        if (b != null) {
            v.setImageViewBitmap(id, b)
            v.setInt(id, "setColorFilter", 0)
        } else {
            v.setImageViewResource(id, R.drawable.ic_music)
            if (paint != null) v.setColor(id, "setColorFilter", paint.text2)
        }
        if (paint != null) v.setColorStateList(id, "setBackgroundTintList", paint.tile)
    }

    private fun controls(v: RemoteViews, l: Look) {
        val busy = l.waking || l.s.loading
        val on = l.s.active
        v.setViewVisibility(R.id.wait, if (busy) View.VISIBLE else View.GONE)
        v.setViewVisibility(R.id.play, if (busy) View.INVISIBLE else View.VISIBLE)
        v.setImageViewResource(R.id.play, if (on) R.drawable.ic_pause else R.drawable.ic_play)
        v.setContentDescription(R.id.play, l.t.getString(if (on) R.string.pause else R.string.play))
        v.setImageViewResource(R.id.like, if (l.s.liked) R.drawable.ic_heart_fill else R.drawable.ic_heart)
        v.setContentDescription(R.id.like, l.t.getString(if (l.s.liked) R.string.unlike else R.string.like))
        // Nothing to play or a question only the window can show: the button opens RustY. A press while loading means "stop".
        val play = if (l.s.empty || l.attention) open(l.c, 2, null) else PlaybackService.pending(l.c, PlaybackService.TOGGLE)
        v.setOnClickPendingIntent(R.id.playbox, play)
        v.setOnClickPendingIntent(R.id.play, play)
        v.setOnClickPendingIntent(R.id.wait, play)
        // Liking needs an account.
        v.setOnClickPendingIntent(R.id.like, if (l.s.loggedIn == true) PlaybackService.pending(l.c, PlaybackService.LIKE) else open(l.c, 3, "\"login\""))
    }

    private fun tiles(v: RemoteViews, l: Look, kind: Kind, p: Plan, paint: Paints) {
        val list = if (kind == Kind.RECENT) l.recent else l.shelf
        v.setOnClickPendingIntent(R.id.prev, PlaybackService.pending(l.c, PlaybackService.PREV))
        v.setOnClickPendingIntent(R.id.next, PlaybackService.pending(l.c, PlaybackService.NEXT))
        val rows = listOf(R.id.tiles1, R.id.tiles2)
        rows.forEach { v.removeAllViews(it) }
        val out = kind == Kind.SHELF && l.s.loggedIn == false
        val empty = p.rows > 0 && (list.isEmpty() || out)
        v.setViewVisibility(R.id.hint, if (empty) View.VISIBLE else View.GONE)
        if (empty) {
            v.setTextViewText(R.id.hint, l.t.getString(if (out) R.string.login_hint else if (kind == Kind.SHELF) R.string.shelf_hint else R.string.recent_hint))
            v.setColor(R.id.hint, "setTextColor", paint.text)
            v.setColorStateList(R.id.hint, "setBackgroundTintList", paint.tile)
            v.setOnClickPendingIntent(R.id.hint, open(l.c, 4, if (out) "\"login\"" else null))
        }
        rows.forEachIndexed { r, row ->
            val part = if (empty || r >= p.rows) emptyList() else list.drop(r * p.columns).take(p.columns)
            v.setViewVisibility(row, if (part.isEmpty()) View.GONE else View.VISIBLE)
            if (part.isEmpty()) return@forEachIndexed
            for (i in 0 until p.columns) {
                val cell = RemoteViews(l.c.packageName, R.layout.w_tile)
                val tile = part.getOrNull(i)
                if (tile == null) { cell.setViewVisibility(R.id.tile, View.INVISIBLE); v.addView(row, cell); continue }
                cell.setViewLayoutWidth(R.id.pic, p.tile.toFloat(), COMPLEX_UNIT_DIP)
                cell.setViewLayoutHeight(R.id.pic, p.tile.toFloat(), COMPLEX_UNIT_DIP)
                cell.setViewVisibility(R.id.name, if (p.names || p.rows == 2) View.VISIBLE else View.GONE)
                cell.setTextViewText(R.id.name, tile.title)
                cell.setColor(R.id.name, "setTextColor", paint.text2)
                cell.setContentDescription(R.id.tile, tile.title)
                val b = l.pic(tile.image, 160)
                if (tile.round) cell.setInt(R.id.pic, "setBackgroundResource", R.drawable.w_round)
                cell.setColorStateList(R.id.pic, "setBackgroundTintList", paint.tile)
                if (b != null) cell.setImageViewBitmap(R.id.pic, b)
                else {
                    val gap = (p.tile * l.c.resources.displayMetrics.density * 0.3f).toInt()
                    cell.setViewPadding(R.id.pic, gap, gap, gap, gap)
                    cell.setImageViewResource(R.id.pic, if (tile.heart) R.drawable.ic_heart_fill else R.drawable.ic_music)
                    cell.setColor(R.id.pic, "setColorFilter", if (tile.heart) paint.acc else paint.text2)
                }
                val code = 100 + kind.ordinal * 20 + r * p.columns + i
                cell.setOnClickPendingIntent(R.id.tile,
                    if (kind == Kind.RECENT) PendingIntent.getForegroundService(l.c, code, Core.service(PlaybackService.PLAY_TILE).putExtra(PlaybackService.TILE, tile.raw), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    else open(l.c, code, tile.raw))
                v.addView(row, cell)
            }
        }
    }

    private fun disc(l: Look, side: Float): RemoteViews {
        val v = RemoteViews(l.c.packageName, R.layout.w_disc)
        val size = side.coerceAtLeast(60f)
        v.setViewLayoutWidth(R.id.disc, size, COMPLEX_UNIT_DIP)
        v.setViewLayoutHeight(R.id.disc, size, COMPLEX_UNIT_DIP)
        l.disc?.let { v.setImageViewBitmap(R.id.big, it) } ?: v.setImageViewResource(R.id.big, R.drawable.p_disc)
        val (title, sub) = words(l)
        v.setContentDescription(R.id.big, "$title · $sub")
        v.setViewVisibility(R.id.like, if (l.s.empty || size < 120) View.GONE else View.VISIBLE)
        v.setColor(R.id.like, "setColorFilter", if (l.s.liked) R.color.my_acc else R.color.my_text)
        val circle = if (size < 130) 48f else 56f
        v.setViewLayoutWidth(R.id.playbox, circle, COMPLEX_UNIT_DIP)
        v.setViewLayoutHeight(R.id.playbox, circle, COMPLEX_UNIT_DIP)
        controls(v, l)
        v.setOnClickPendingIntent(R.id.big, open(l.c, 1, if (l.s.empty) null else "\"now\""))
        return v
    }

    private fun open(c: Context, code: Int, what: String?): PendingIntent =
        PendingIntent.getActivity(c, if (what == null) 0x500 + code else 0x600 + code + (what.hashCode() and 0xfff) * 0x1000, MainActivity.intent(c, what), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** The cover as a record: round, with a rim and a hole. */
    private fun record(b: Bitmap): Bitmap {
        val px = 480
        val out = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val m = px / 2f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.shader = BitmapShader(b, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply { setLocalMatrix(Matrix().apply { setScale(px / b.width.toFloat(), px / b.height.toFloat()) }) }
        canvas.drawCircle(m, m, m - 1, paint)
        paint.shader = null
        paint.style = Paint.Style.STROKE
        paint.color = 0x40000000
        paint.strokeWidth = 3f
        for (r in listOf(0.98f, 0.72f, 0.5f)) canvas.drawCircle(m, m, m * r, paint)
        paint.style = Paint.Style.FILL
        paint.color = 0xff17201e.toInt()
        canvas.drawCircle(m, m, m * 0.13f, paint)
        paint.color = 0xfff4f8f6.toInt()
        canvas.drawCircle(m, m, m * 0.045f, paint)
        return out
    }

    /** The cover's main color, dark enough for white text. */
    fun coverColor(b: Bitmap): Int {
        val n = 24
        val small = Bitmap.createScaledBitmap(b, n, n, true)
        val px = IntArray(n * n)
        small.getPixels(px, 0, n, 0, 0, n, n)
        val weight = FloatArray(18)
        val sum = Array(18) { FloatArray(3) }
        val hsv = FloatArray(3)
        for (p in px) {
            Color.colorToHSV(p, hsv)
            val w = hsv[1] * hsv[2]
            if (w < 0.06f) continue
            val bin = (hsv[0] / 20).toInt().coerceIn(0, 17)
            weight[bin] += w
            for (i in 0..2) sum[bin][i] += hsv[i] * w
        }
        val best = weight.indices.maxBy { weight[it] }
        if (weight[best] < 6f) return Color.HSVToColor(floatArrayOf(170f, 0.12f, 0.26f))
        val h = sum[best][0] / weight[best]; val s = sum[best][1] / weight[best]
        // Yellow and green look brighter than red and blue at the same value.
        val top = if (h in 40f..190f) 0.34f else 0.44f
        return Color.HSVToColor(floatArrayOf(h, s.coerceIn(0.25f, 0.72f), (sum[best][2] / weight[best]).coerceIn(0.28f, top)))
    }

    /** Real pictures of the widgets for the phone's widget list (Android 15 and newer). */
    fun previews(c: Context) {
        if (Build.VERSION.SDK_INT < 35) return
        val p = c.getSharedPreferences("previews", Context.MODE_PRIVATE)
        // Android keeps the pictures as references into this very APK: any other build needs them again.
        val installed = c.packageManager.getPackageInfo(c.packageName, 0).lastUpdateTime
        if (p.getLong("installed", 0) == installed) return
        worker.execute {
            runCatching {
                val t = text(c)
                val look = Look(c, NowState(id = "x", title = t.getString(R.string.sample_title), artist = t.getString(R.string.sample_artist), loggedIn = true, lang = Now.state.lang), false, false,
                    List(5) { Tile("", "", false, false, "") }, List(5) { Tile("", "", false, it == 0, "") }, sampleCover())
                val m = AppWidgetManager.getInstance(c)
                val size = mapOf(Kind.ROW to SizeF(330f, 76f), Kind.SHELF to SizeF(330f, 170f), Kind.RECENT to SizeF(330f, 170f), Kind.DISC to SizeF(160f, 160f))
                val ok = Kind.entries.map { m.setWidgetPreview(ComponentName(c, it.type), android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, build(look, it, size[it]!!.width, size[it]!!.height)) }
                if (ok.all { it }) p.edit().putLong("installed", installed).apply()
            }.onFailure { Log.w(TAG, "previews", it) }
        }
    }

    private fun sampleCover(): Bitmap {
        val b = Bitmap.createBitmap(360, 360, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(b)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        canvas.drawColor(0xff1d5c66.toInt())
        paint.color = 0xffffb454.toInt()
        canvas.drawCircle(180f, 150f, 78f, paint)
        paint.color = 0xff12302c.toInt()
        canvas.drawOval(-120f, 210f, 480f, 520f, paint)
        return b
    }
}
