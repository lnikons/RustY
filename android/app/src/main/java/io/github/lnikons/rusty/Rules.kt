package io.github.lnikons.rusty

import java.net.URI

/** What may load, open or be saved. The same rules as in the Windows app (engine.rs, system.rs, themes.rs). */
object Rules {
    const val REPO = "https://github.com/lnikons/RustY"

    private fun host(url: String): String? = runCatching { URI(url) }.getOrNull()
        ?.takeIf { it.scheme == "https" && it.userInfo == null }?.host?.lowercase()

    private fun String.within(vararg domains: String) = domains.any { this == it || endsWith(".$it") }

    /** Only Google and YouTube pages may load in the music page (sign-in goes through several of them). */
    fun engineMayLoad(url: String): Boolean {
        if (url == "about:blank") return true
        // Sign-in addresses can carry characters that URI refuses: only the part before the query matters here.
        val host = host(url.substringBefore('?').substringBefore('#')) ?: return false
        return host.within("youtube.com", "google.com") || Regex("accounts\\.google\\.((co|com)\\.)?[a-z]{2}").matches(host)
    }

    fun linkAllowed(url: String): Boolean {
        val clean = runCatching { URI(url).normalize().toString() }.getOrNull() ?: return false
        if (host(url) == null || clean != url || Regex("%2e", RegexOption.IGNORE_CASE).containsMatchIn(url)) return false
        return url == REPO || url.startsWith("$REPO/") || url.startsWith("https://music.youtube.com/")
    }

    fun imageAllowed(url: String): Boolean {
        val host = host(url) ?: return false
        return host == "i.ytimg.com" || host.endsWith(".googleusercontent.com") || host.endsWith(".ggpht.com") || url.startsWith("https://music.youtube.com/image/")
    }

    /** Asks Google's image server for the size we need; other addresses stay as they are. */
    fun sized(url: String, px: Int): String =
        if (Regex("googleusercontent\\.com|ggpht\\.com").containsMatchIn(url)) url.replace(Regex("=(w\\d+-h\\d+|s\\d+)[^=]*$"), "=w$px-h$px-l90-rj") else url

    /** A theme name is a single folder name, never a path. */
    /** Files of the music page that may be kept for opening it without a connection. */
    fun keptAllowed(url: String, type: String) =
        url == "https://music.youtube.com/" && type == "text/html" || url.startsWith("https://music.youtube.com/s/") && type == "text/javascript"

    fun themeNameOk(name: String) = name.isNotEmpty() && name.length <= 80 && !name.startsWith(".") &&
        !name.endsWith(".") && !name.endsWith(" ") && name.none { it in "/\\:*?\"<>|" || it.isISOControl() }

    /** Reads Spicetify's `color.ini`: `[scheme]` sections with `key = RRGGBB`. Anything else is ignored. */
    fun parseIni(text: String): List<Pair<String, Map<String, String>>> {
        val out = mutableListOf<Pair<String, MutableMap<String, String>>>()
        for (raw in text.removePrefix("\uFEFF").lines()) {
            val line = raw.substringBefore(';').trim()
            if (line.startsWith("[") && line.endsWith("]")) out += line.drop(1).dropLast(1).trim() to sortedMapOf()
            else if ('=' in line) {
                val k = line.substringBefore('=').trim().lowercase()
                val v = line.substringAfter('=').trim().trimStart('#')
                if (!Regex("[a-z0-9_-]+").matches(k) || !Regex("[0-9a-fA-F]{6}").matches(v)) continue
                if (out.isEmpty()) out += "Default" to sortedMapOf()
                out.last().second[k.replace('_', '-')] = "#${v.lowercase()}"
            }
        }
        return out.filter { it.second.isNotEmpty() }
    }

    /** Version in a release file for phones, e.g. RustY_0.2.0_android.apk → 0.2.0. */
    fun apkVersion(name: String): String? = Regex("RustY_(\\d+\\.\\d+\\.\\d+)_android\\.apk").matchEntire(name)?.groupValues?.get(1)

    fun newer(a: String, b: String): Boolean {
        val (x, y) = listOf(a, b).map { v -> v.split(".").map { it.toIntOrNull() ?: 0 } }
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }
            if (d != 0) return d > 0
        }
        return false
    }
}
