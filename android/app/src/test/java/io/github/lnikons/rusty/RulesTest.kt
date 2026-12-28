package io.github.lnikons.rusty

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RulesTest {
    @Test fun onlyGooglePagesLoadInTheMusicPage() {
        for (u in listOf("https://music.youtube.com/", "https://accounts.google.com/v3/signin?x={a|b}", "https://accounts.google.com.ua/x", "https://accounts.google.pl/x", "about:blank"))
            assertTrue(u, Rules.engineMayLoad(u))
        for (u in listOf("http://music.youtube.com/", "https://evil.com/?https://music.youtube.com", "https://youtube.com.evil.com/", "https://notyoutube.com/", "https://music.youtube.com@evil.com/",
            "intent://music.youtube.com/#Intent;end", "file:///sdcard/x", "javascript:alert(1)", "https://accounts.google.evil/x"))
            assertFalse(u, Rules.engineMayLoad(u))
    }

    @Test fun linksOpenOnlyTheProjectAndTheMusicSite() {
        assertTrue(Rules.linkAllowed("${Rules.REPO}/releases/latest"))
        assertTrue(Rules.linkAllowed("https://music.youtube.com/watch?v=abc"))
        for (u in listOf("${Rules.REPO}/../other", "${Rules.REPO}/%2e%2e/other", "${Rules.REPO}Evil", "https://github.com/", "http://music.youtube.com/", "https://music.youtube.com.evil.com/"))
            assertFalse(u, Rules.linkAllowed(u))
    }

    @Test fun imagesComeOnlyFromGoogle() {
        assertTrue(Rules.imageAllowed("https://lh3.googleusercontent.com/a=w60-h60-l90-rj"))
        assertTrue(Rules.imageAllowed("https://music.youtube.com/image/mixart?r=1"))
        for (u in listOf("https://music.youtube.com/other", "http://i.ytimg.com/a", "https://googleusercontent.com.evil.com/a", "content://x")) assertFalse(u, Rules.imageAllowed(u))
        assertEquals("https://lh3.googleusercontent.com/a=w360-h360-l90-rj", Rules.sized("https://lh3.googleusercontent.com/a=w60-h60-l90-rj", 360))
        assertEquals("https://i.ytimg.com/vi/a/hq.jpg", Rules.sized("https://i.ytimg.com/vi/a/hq.jpg", 360))
    }

    @Test fun themeNamesAreNeverPaths() {
        assertTrue(Rules.keptAllowed("https://music.youtube.com/", "text/html"))
        assertTrue(Rules.keptAllowed("https://music.youtube.com/s/player/1/base.js", "text/javascript"))
        for (u in listOf("https://music.youtube.com/logout", "https://evil.com/s/x.js", "https://music.youtube.com.evil.com/s/x.js")) assertFalse(u, Rules.keptAllowed(u, "text/javascript"))
        assertTrue(Rules.themeNameOk("Мій Dribbblish 2"))
        for (n in listOf("", ".", "..", "../a", "a/b", "a\\b", "C:", "a\u0000", "a.", "x".repeat(81))) assertFalse(n, Rules.themeNameOk(n))
    }

    @Test fun readsSpicetifyColours() {
        val got = Rules.parseIni("\uFEFF[Base]\ntext = FFFFFF ; white\nmain_bg=#101010\nbad = red\n[Empty]\n[Two]\ntext = 000000")
        assertEquals(listOf("Base", "Two"), got.map { it.first })
        assertEquals(mapOf("main-bg" to "#101010", "text" to "#ffffff"), got[0].second)
    }

    @Test fun updatesGoOnlyForward() {
        assertEquals("0.2.0", Rules.apkVersion("RustY_0.2.0_android.apk"))
        for (n in listOf("RustY_0.2.0_x64-setup.exe", "RustY_0.2_android.apk", "xRustY_0.2.0_android.apk", "RustY_0.2.0_android.apk.sig")) assertEquals(n, null, Rules.apkVersion(n))
        assertTrue(Rules.newer("0.10.0", "0.9.9"))
        assertFalse(Rules.newer("0.1.2", "0.1.2"))
        assertFalse(Rules.newer("0.1.1", "0.1.2"))
    }
}
