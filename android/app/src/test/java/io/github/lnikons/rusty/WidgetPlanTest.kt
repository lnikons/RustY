package io.github.lnikons.rusty

import org.junit.Assert.assertTrue
import org.junit.Test

/** Every size a launcher can give: nothing may stick out of the widget and "play" is always there. */
class WidgetPlanTest {
    @Test fun everythingFitsInEverySize() {
        for (kind in listOf(Kind.ROW, Kind.SHELF, Kind.RECENT)) for (w in 110..480 step 7) for (h in 50..460 step 7) {
            val p = Widgets.plan(kind, w.toFloat(), h.toFloat())
            val at = "$kind ${w}x$h $p"
            val inner = w - 2 * p.pad
            assertTrue(at, R.id.play in p.buttons)
            assertTrue("$at: height of the player", p.art + 2 * p.pad <= h)
            val used = p.art + 48 + (p.buttons.size - 1) * 44 + if (p.words && !p.big) 60 else 0
            if (p.buttons.size > 1) assertTrue("$at: width $used of $inner", used <= inner)
            if (p.rows > 0) {
                assertTrue("$at: tiles in width", p.columns * (p.tile + 8) - 8 <= inner)
                assertTrue("$at: tiles in height", p.rows * (p.tile + if (p.names) 20 else 0) + p.art + 2 * p.pad <= h)
                assertTrue("$at: tile is big enough to press", p.tile >= 36)
            }
        }
    }

    @Test fun biggerWidgetsShowMore() {
        val small = Widgets.plan(Kind.SHELF, 160f, 80f)
        val wide = Widgets.plan(Kind.SHELF, 344f, 80f)
        val tall = Widgets.plan(Kind.SHELF, 344f, 190f)
        assertTrue(small.buttons.size == 1 && wide.buttons.size == 3)
        assertTrue(wide.rows == 0 && tall.rows == 1 && tall.columns == 4)
        assertTrue(Widgets.plan(Kind.RECENT, 344f, 290f).rows == 2)
    }
}
