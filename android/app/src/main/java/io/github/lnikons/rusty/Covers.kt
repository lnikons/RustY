package io.github.lnikons.rusty

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** Cover pictures, kept on the phone so that widgets have them after a restart and without a connection. */
object Covers {
    private const val MAX = 10 * 1024 * 1024
    private const val KEEP = 80

    private fun dir(c: Context) = File(c.filesDir, "covers").apply { mkdirs() }
    /** Pictures of downloaded songs: they stay as long as the songs do. */
    private fun pinned(c: Context) = File(c.filesDir, "pinned").apply { mkdirs() }
    private fun name(url: String) = MessageDigest.getInstance("SHA-1").digest(url.toByteArray()).joinToString("") { "%02x".format(it) }
    private fun file(c: Context, url: String) = File(pinned(c), name(url)).takeIf { it.isFile } ?: File(dir(c), name(url))

    /** Not on the main thread. */
    fun pin(c: Context, url: String): ByteArray = bytes(c, url).also { File(pinned(c), name(url)).writeBytes(it) }
    fun unpin(c: Context, url: String) { File(pinned(c), name(url)).delete() }

    /** Not on the main thread. */
    fun bytes(c: Context, url: String): ByteArray {
        require(Rules.imageAllowed(url)) { "host is not allowed" }
        val f = file(c, url)
        if (f.isFile) return f.readBytes().also { f.setLastModified(System.currentTimeMillis()) }
        val con = URL(url).openConnection() as HttpURLConnection
        try {
            // No redirects: they could lead away from the hosts checked above.
            con.instanceFollowRedirects = false
            con.connectTimeout = 10_000
            con.readTimeout = 15_000
            check(con.responseCode == 200) { "HTTP ${con.responseCode}" }
            val out = ByteArrayOutputStream()
            con.inputStream.use { input ->
                val part = ByteArray(16 * 1024)
                while (true) {
                    val n = input.read(part)
                    if (n < 0) break
                    check(out.size() + n <= MAX) { "image is too big" }
                    out.write(part, 0, n)
                }
            }
            val data = out.toByteArray()
            val tmp = File.createTempFile("cover", null, c.cacheDir)
            tmp.writeBytes(data)
            tmp.renameTo(f)
            dir(c).listFiles()?.sortedByDescending { it.lastModified() }?.drop(KEEP)?.forEach { it.delete() }
            return data
        } finally { con.disconnect() }
    }

    fun saved(c: Context, url: String) = url.isNotEmpty() && Rules.imageAllowed(url) && file(c, url).isFile

    /** A square picture `px` wide, or null when there is none. Not on the main thread. */
    fun square(c: Context, url: String, px: Int): Bitmap? = runCatching {
        val data = bytes(c, url)
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, size)
        var step = 1
        while (minOf(size.outWidth, size.outHeight) / (step * 2) >= px) step *= 2
        val b = BitmapFactory.decodeByteArray(data, 0, data.size, BitmapFactory.Options().apply { inSampleSize = step }) ?: return null
        val side = minOf(b.width, b.height)
        val cut = Bitmap.createBitmap(b, (b.width - side) / 2, (b.height - side) / 2, side, side)
        if (side == px) cut else Bitmap.createScaledBitmap(cut, px, px, true)
    }.getOrNull()
}
