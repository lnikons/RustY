package io.github.lnikons.rusty

import android.content.Context
import android.util.Log
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * A copy of the YouTube Music page's own files. With songs downloaded in it, the page has to open without a connection too,
 * and it can't do that by itself. The copy knows whose account it is, so it lives next to the cookies and goes away with them.
 */
object Kept {
    private const val MAX_FILES = 60
    private const val MAX_SIZE = 32 * 1024 * 1024

    /** The page is served from the copy. */
    @Volatile var serving = false

    // One thread: the parts come one after another and have to be written that way.
    private val io = Executors.newSingleThreadExecutor()
    private val coming = mutableListOf<Pair<String, String>>()

    private fun dir(c: Context) = File(c.noBackupFilesDir, "page")
    private fun new(c: Context) = File(c.noBackupFilesDir, "page.new")

    /** The copy replaces the old one only when all of it is on the phone: a half-written one is never used. */
    fun save(c: Context, message: String) = io.execute {
        runCatching {
            val p = JSONObject(message).getJSONObject("payload")
            val n = p.getInt("n")
            val url = p.getString("url")
            val type = p.getString("type")
            val text = p.getString("text")
            if (n == 0) {
                coming.clear()
                new(c).deleteRecursively()
                new(c).mkdirs()
            }
            check(n == coming.size && p.getInt("of") <= MAX_FILES && text.length <= MAX_SIZE && Rules.keptAllowed(url, type)) { "bad part" }
            File(new(c), "$n").writeText(text)
            coming += url to type
            if (coming.size < p.getInt("of")) return@runCatching
            File(new(c), "list.json").writeText(JSONArray(coming.map { JSONArray(listOf(it.first, it.second)) }).toString())
            coming.clear()
            dir(c).deleteRecursively()
            check(new(c).renameTo(dir(c))) { "could not replace the old copy" }
        }.onFailure { Log.w(TAG, "the page was not kept", it) }
    }

    fun forget(c: Context) = io.execute { dir(c).deleteRecursively(); new(c).deleteRecursively() }

    fun exists(c: Context) = File(dir(c), "list.json").isFile

    /** A file of the copy, if the page is being served from it. */
    fun file(c: Context, url: String): WebResourceResponse? = if (!serving) null else runCatching {
        val list = JSONArray(File(dir(c), "list.json").readText())
        val n = (0 until list.length()).firstOrNull { list.getJSONArray(it).getString(0) == url } ?: return null
        WebResourceResponse(list.getJSONArray(n).getString(1), "utf-8", File(dir(c), "$n").inputStream())
    }.getOrNull()
}
